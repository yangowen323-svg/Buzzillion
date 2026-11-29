import { randomUUID } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, expect, it } from 'vitest';
import type { RoomView } from '../lib/multiplayer/contracts';

let db: PGlite;
let users = 0;

beforeAll(async () => {
  db = await PGlite.create();
  await db.exec(`create role anon; create role authenticated; create role service_role bypassrls;
    create schema auth; create table auth.users(id uuid primary key);
    create function auth.uid() returns uuid language sql stable as 'select null::uuid';`);
  for (const file of (await readdir('supabase/migrations')).sort()) {
    await db.exec(await readFile('supabase/migrations/' + file, 'utf8'));
  }
}, 30_000);
afterAll(async () => db?.close());

async function one<T>(sql: string, args: unknown[] = []) {
  return (await db.query<{ value: T }>(sql, args)).rows[0].value;
}

async function player(established = false) {
  const id = randomUUID();
  await db.query('insert into auth.users values($1)', [id]);
  await db.query('insert into public.profiles(user_id,username) values($1,$2)', [id, 'phase_seven_' + ++users]);
  if (established) await db.query('insert into public.player_totals(user_id,eligible_matches) values($1,5)', [id]);
  return id;
}

it('records verified Classic once, caps daily gameplay XP, and leaves lifetime rules intact', async () => {
  const user = await player();
  await db.exec(`update public.season_periods set starts_at=now()-interval '1 minute',
    ends_at=now()-interval '1 minute'+interval '60 days' where name='The First Bloom'`);
  const at = new Date().toISOString();
  const play = (match: string, correct: number) => one<string[]>(
    'select public.p7_record_classic($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) as value',
    [user, match, correct * 90, correct, 7 - correct, 'Beginner',
      JSON.stringify({ Bees: { correct, total: 7 } }), at, 25_000, correct ? 65 : 0, correct, correct],
  );
  const id = randomUUID();
  expect(await play(id, 7)).toContain('perfect-hive');
  expect(await play(id, 7)).toContain('perfect-hive');
  await play(randomUUID(), 1);
  for (let i = 0; i < 8; i++) await play(randomUUID(), 6);

  expect(await one('select matches as value from public.player_totals where user_id=$1', [user])).toBe(10);
  expect(await one('select count(*)::int as value from public.p7_game_events where user_id=$1', [user])).toBe(9);
  expect(await one("select sum(xp)::int as value from public.season_xp_events where user_id=$1 and event_key like 'classic:%'", [user])).toBe(180);
  expect(await one('select games as value from public.p7_daily_xp_budget where user_id=$1', [user])).toBe(6);

  await db.exec('set role authenticated');
  try {
    await expect(db.query('select * from public.p7_game_events')).rejects.toThrow(/permission denied/);
    await expect(play(randomUUID(), 7)).rejects.toThrow(/permission denied/);
  } finally {
    await db.exec('reset role');
  }
});

const deck = Array.from({ length: 5 }, (_, i) => ({
  prompt: { id: 'test-' + i, prompt: 'Name a fixture answer.', category: 'Bees', difficulty: 'Beginner' },
  lookup: { honey: 0 },
  answers: [{ label: 'Honey', weight: 10 }],
}));
type Packet = { view: RoomView; notice?: string };
const action = (actor: string, room: string | null, kind: string, data: object = {}) =>
  one<Packet>('select public.mp_action($1,false,$2,$3,$4) as value', [actor, kind, room, JSON.stringify(data)]);
const expire = (room: string) =>
  db.query("update public.mp_rooms set deadline=clock_timestamp()-interval '1 second' where id=$1", [room]);

it('settles private play but excludes explicit leavers and the same qualifying roster on the same UTC date', async () => {
  const roster = await Promise.all(Array.from({ length: 4 }, () => player(true)));
  async function match(code: string, withLeaver: boolean) {
    const settings = { rounds: 5, seconds: 15, maxPlayers: 4, guests: true, filters: {} };
    const { view: { id: room } } = await one<Packet>('select public.mp_create($1,false,$2,$3,$4,$5) as value',
      [roster[0], 'Host', code, randomUUID(), JSON.stringify(settings)]);
    for (const user of roster.slice(1)) await action(user, null, 'join', { code, name: 'Player' });
    for (const user of roster) await action(user, room, 'ready', { ready: true });
    const { view } = await action(roster[0], room, 'sync');
    await action(roster[0], room, 'start', { version: view.version, deck });
    for (let round = 1; round <= 5; round++) {
      await expire(room);
      await action(roster[0], room, 'sync');
      if (round === 3 && withLeaver) {
        await action(roster[3], room, 'leave');
        await action(roster[3], null, 'join', { code, name: 'Player' });
      }
      for (const user of roster) expect((await action(user, room, 'submit', { round, answer: 'honey' })).notice).toBe('accepted');
      await expire(room);
      await action(roster[0], room, 'sync');
      await expire(room);
      await action(roster[0], room, 'sync');
    }
    return room;
  }

  const first = await match('BUGH23', true);
  const second = await match('BUGH24', true);
  expect(await one("select count(*)::int as value from public.p7_game_events where event_key='room:'||$1", [first])).toBe(3);
  expect(await one("select count(*)::int as value from public.p7_game_events where event_key='room:'||$1", [second])).toBe(0);
  expect(await one('select count(*)::int as value from public.mp_player_results where room_id=$1', [second])).toBe(4);
});

it('simulates casual, moderate and frequent activity against the production XP and mission rules', async () => {
  // A separate synthetic 60-day period follows the test season. Its players
  // share a deterministic mix of modes, rarity, accuracy and category pools.
  const participants = await Promise.all(Array.from({ length: 3 }, () => player()));
  await db.exec(await readFile('tests/support/season-simulation.sql', 'utf8'));
  const result = await one<{ gamesPerDay: number; level10: number; level25: number; level50: number | null; xp: number }[]>(
    'select pg_temp.simulate_first_bloom($1::uuid[]) as value', [participants],
  );
  console.info('Season simulation', JSON.stringify(result));
  expect(result.map(row => [row.gamesPerDay,row.level10,row.level25,row.level50]))
    .toEqual([[1,13,30,57],[3,6,14,27],[6,4,9,17]]);
}, 90_000);

it('pages completed seasons and restricts the reward log to administrators', async () => {
  const user = await player();
  const admin = await player();
  await db.query('insert into public.season_admins(user_id) values($1)', [admin]);
  await db.exec(`insert into public.season_periods(name,status,starts_at,ends_at,activated_at,completed_at)
    select 'Archive '||i,'completed',starts,starts+interval '60 days',starts,starts+interval '60 days'
    from generate_series(1,13) i cross join lateral (
      select timestamptz '2040-01-01 00:00+00'+i*interval '90 days' as starts
    ) dates`);
  const first = await one<{ archive: { name: string }[]; hasMore: boolean }>(
    'select public.season_archive($1,1) as value', [user],
  );
  const second = await one<{ archive: { name: string }[]; hasMore: boolean }>(
    'select public.season_archive($1,2) as value', [user],
  );
  expect(first.archive).toHaveLength(12);
  expect(first.hasMore).toBe(true);
  expect(second.archive[0].name).toBe('Archive 1');
  expect(second.hasMore).toBe(false);
  const ledger = (actor: string) => one<{ rows?: { kind: string }[]; error?: string }>(
    "select public.season_admin($1,'transactions','{}') as value", [actor],
  );
  expect(await ledger(user)).toEqual({ error: 'forbidden' });
  expect((await ledger(admin)).rows?.map(row => row.kind)).toContain('xp');
});

it('credits Haste only when its time is used and counts a delivered Inspire hint', async () => {
  const user = await player();
  const { view } = await one<Packet>('select public.enh_solo($1,false,$2,$3,$4,$5) as value', [
    user, 'TAKE22', randomUUID(), JSON.stringify(['haste','inspire','focus']), JSON.stringify([...deck,...deck]),
  ]);
  for (let round=1;round<=10;round++) {
    await expire(view.id);
    await action(user,view.id,'sync');
    const ability = ['haste','inspire','haste','focus'][round-1];
    if (ability) expect((await action(user,view.id,'ability',{ round,ability,requestId:randomUUID() })).notice).toBe('ability_activated');
    expect((await action(user,view.id,'submit',{ round,answer:'honey' })).notice).toBe('accepted');
    if (round===3) {
      // Shift the timestamp within the accepted extension, simulating a late answer
      // without a real-time delay in the test database.
      await db.query(`update public.mp_answers answer set p7_submitted_at=activation.deadline-interval '4 seconds'
        from public.enh_activations activation
        where activation.room_id=answer.room_id and activation.player=answer.player and activation.round=answer.round
          and answer.room_id=$1 and answer.round=$2`, [view.id,round]);
    }
    await expire(view.id);
    await action(user,view.id,'sync');
    await db.query("update public.mp_rates set ends_at=clock_timestamp()-interval '1 second' where key=$1", ['answer:'+view.me]);
  }
  expect(await one("select (facts->>'abilities')::int as value from public.p7_game_events where event_key='room:'||$1", [view.id])).toBe(3);
});
