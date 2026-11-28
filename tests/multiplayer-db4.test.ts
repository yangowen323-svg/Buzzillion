import { PGlite } from '@electric-sql/pglite';
import { randomUUID } from 'node:crypto';
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { RoomView } from '../lib/multiplayer/contracts';

let db: PGlite;
let storage: string;
const actors = Array.from({ length: 16 }, randomUUID);
const plan = { rounds: 5, seconds: 15, maxPlayers: 4, guests: true, filters: {} };
const deck = Array.from({ length: 5 }, (_, index) => ({
  prompt: {
    id: 'test-' + index,
    prompt: 'Name a test item ' + index,
    category: 'Items',
    difficulty: 'Beginner',
  },
  lookup: { alpha: 0, first: 0, beta: 1 },
  answers: [
    { label: 'Alpha', weight: 50 },
    { label: 'Beta', weight: 50 },
  ],
}));
type Packet = { view: RoomView; notice?: string; error?: string; left?: boolean };
const json = (value: unknown) => JSON.stringify(value);
async function packet(sql: string, args: unknown[]) {
  const result = await db.query<{ data: Packet }>(sql, args);
  return result.rows[0].data;
}
async function create(code: string, settings = plan, actor: string = actors[0], request = randomUUID()) {
  return packet('select public.mp_create($1,false,$2,$3,$4,$5) as data', [
    actor,
    'Host',
    code,
    request,
    json(settings),
  ]);
}
async function act(actor: string, action: string, room: string | null, payload: object = {}, guest = false) {
  return packet('select public.mp_action($1,$2,$3,$4,$5) as data', [actor, guest, action, room, json(payload)]);
}
const joinRoom = (actor: string, code: string, guest = false) =>
  act(actor, 'join', null, { code, name: 'Hive player' }, guest);
async function overdue(room: string) {
  await db.query("update public.mp_rooms set deadline=clock_timestamp()-interval '1 ms' where id=$1", [room]);
}
async function begin(code: string, group: string[], maxPlayers = group.length) {
  const created = await create(code, { ...plan, maxPlayers }, group[0]);
  const room = created.view.id;
  await Promise.all(group.slice(1).map((actor) => joinRoom(actor, code)));
  await Promise.all(group.map((actor) => act(actor, 'ready', room, { ready: true })));
  const current = await act(group[0], 'sync', room);
  const start = await act(group[0], 'start', room, { version: current.view.version, deck });
  expect(start.view.phase).toBe('countdown');
  return room;
}

beforeAll(async () => {
  storage = await mkdtemp(join(tmpdir(), 'buzz-mp-postgres-'));
  db = await PGlite.create(storage);
  await db.exec(`create role anon; create role authenticated; create role service_role bypassrls;
    create schema auth; create table auth.users(id uuid primary key);
    create function auth.uid() returns uuid language sql stable as
      'select nullif(current_setting(''request.jwt.claim.sub'',true),'''')::uuid';
    grant usage on schema auth to anon, authenticated;
    grant execute on function auth.uid() to anon, authenticated;`);
  const folder = new URL('../supabase/migrations/', import.meta.url);
  for (const file of (await readdir(folder)).sort())
    await db.exec(await readFile(new URL(file, folder), 'utf8'));
  for (const id of actors) await db.query('insert into auth.users values($1)', [id]);
  await db.exec('set role service_role');
}, 30_000);
afterAll(async () => {
  await db?.close();
  if (storage) await rm(storage, { recursive: true, force: true });
});

describe('persistent private multiplayer SQL', () => {
  it('guards room access, private answers and join capacity', async () => {
    const attempts = await Promise.all(Array.from({ length: 4 }, () =>
      db.query("select public.mp_gate('entry:test',3,60) as allowed"),
    ));
    expect(attempts.flatMap(result => result.rows)).toEqual([
      { allowed: true }, { allowed: true }, { allowed: true }, { allowed: false },
    ]);
    const nonce = randomUUID();
    const created = await create('ABCD23', { ...plan, maxPlayers: 2 }, actors[0], nonce);
    const room = created.view.id;
    expect((await create('ABCD24', { ...plan, maxPlayers: 2 }, actors[0], nonce)).view.id).toBe(room);
    expect((await joinRoom(actors[1], 'ZZZZ99')).error).toBe('room_unavailable');
    expect((await act(actors[2], 'sync', room)).error).toBe('room_unavailable');
    const joins = await Promise.all(actors.slice(1, 5).map((actor) => joinRoom(actor, 'ABCD23')));
    expect(joins.filter((result) => result.view)).toHaveLength(1);
    expect((await joinRoom(actors[1], 'ABCD23')).view.members).toHaveLength(2);
    expect((await act(actors[1], 'remove', room, { target: created.view.me })).notice).toBe('host_only');
    await db.exec('reset role');
    try {
      await db.query("select set_config('request.jwt.claim.sub',$1,false)", [actors[2]]);
      await db.exec('set role authenticated');
      expect((await db.query('select * from public.mp_signals where room_id=$1', [room])).rows).toEqual([]);
      await expect(db.query('select * from public.mp_rounds')).rejects.toThrow(/permission denied/);
      await expect(act(actors[0], 'sync', room)).rejects.toThrow(/permission denied/);
      await db.exec('reset role');
      await db.query("select set_config('request.jwt.claim.sub',$1,false)", [actors[1]]);
      await db.exec('set role authenticated');
      expect(
        (await db.query('select room_id,version from public.mp_signals where room_id=$1', [room])).rows,
      ).toHaveLength(1);
    } finally {
      await db.exec('reset role; set role service_role');
    }
    await db.query("update public.mp_rooms set expires_at=clock_timestamp()-interval '1 second' where id=$1", [
      room,
    ]);
    expect((await joinRoom(actors[1], 'ABCD23')).error).toBe('room_unavailable');
    expect((await db.query('select public.mp_cleanup() as n')).rows).toContainEqual({ n: 1 });
    expect((await create('ABCD23')).view.code).toBe('ABCD23');
  });

  it('migrates a stale host, reconnects the old host, handles kicks, and rejects guests when disabled', async () => {
    const created = await create('BCDE23', { ...plan, guests: false });
    const room = created.view.id;
    expect((await joinRoom(actors[2], 'BCDE23', true)).error).toBe('room_unavailable');
    const other = await joinRoom(actors[1], 'BCDE23');
    await db.query(
      "update public.mp_members set seen_at=clock_timestamp()-interval '25 seconds' where room_id=$1 and actor=$2",
      [room, actors[0]],
    );
    expect((await act(actors[1], 'sync', room)).view.host).toBe(other.view.me);
    const returned = await act(actors[0], 'sync', room);
    expect(returned.view.members.find((m) => m.id === created.view.me)?.connected).toBe(true);
    expect(returned.view.host).toBe(other.view.me);
    await act(actors[1], 'remove', room, { target: created.view.me });
    expect((await joinRoom(actors[0], 'BCDE23')).error).toBe('room_unavailable');
  });

  it('recovers deadlines after reopening the database and keeps submissions private', async () => {
    const room = await begin('CDEF23', actors.slice(0, 2), 3);
    await db.close();
    db = await PGlite.create(storage);
    await db.exec('set role service_role');
    await overdue(room);
    const first = await act(actors[0], 'sync', room);
    const second = await act(actors[1], 'sync', room);
    expect(first.view.question).toEqual(second.view.question);
    expect(first.view.deadline).toBe(second.view.deadline);
    expect(JSON.stringify(first)).not.toContain('lookup');
    expect((await joinRoom(actors[2], 'CDEF23', true)).view.members.find((m) => m.guest)?.spectator).toBe(true);
    expect((await act(actors[2], 'submit', room, { round: 1, answer: 'alpha' }, true)).notice).toBe(
      'round_closed',
    );
    expect((await act(actors[0], 'submit', room, { round: 1, answer: 'unknown' })).notice).toBe('wrong_answer');
    const submit = await Promise.all([
      act(actors[0], 'submit', room, { round: 1, answer: 'first' }),
      act(actors[0], 'submit', room, { round: 1, answer: 'beta' }),
      act(actors[1], 'submit', room, { round: 1, answer: 'alpha' }),
    ]);
    expect(submit.map((x) => x.notice)).toEqual(['accepted', 'already_submitted', 'accepted']);
    expect(submit[2].view.results).toEqual([]);
    expect(JSON.stringify(submit[2])).not.toContain('Alpha');
    await overdue(room);
    const late = await act(actors[1], 'submit', room, { round: 1, answer: 'beta' });
    expect(late.notice).toBe('round_closed');
    expect(late.view.results[0].distribution).toEqual([{ answer: 'Alpha', count: 2 }]);
    expect(late.view.results[0].scores.every((s) => s.points === 50)).toBe(true);
    expect(late.view.members.filter((m) => !m.spectator).map((m) => m.place)).toEqual([1, 1]);
  });

  it.each([2, 4, 8, 12])(
    'completes a %i-player room with bounded deterministic scores and one reward write',
    async (size) => {
      const group = actors.slice(0, size);
      for (const [idx, actor] of group.entries()) {
        await db.query('insert into public.profiles(user_id,username) values ($1,$2) on conflict do nothing', [
          actor,
          'hive_' + idx,
        ]);
        await db.query(
          'insert into public.player_totals(user_id,eligible_matches) values ($1,5) on conflict do nothing',
          [actor],
        );
      }
      const room = await begin('TEST2' + 'ABCD'[[2, 4, 8, 12].indexOf(size)], group);
      for (let n = 1; n <= 5; n++) {
        await overdue(room);
        expect((await act(group[0], 'sync', room)).view.phase).toBe('question');
        await Promise.all(
          group.map((actor, i) => act(actor, 'submit', room, { round: n, answer: i === 0 ? 'beta' : 'alpha' })),
        );
        await overdue(room);
        const reveal = await act(group[0], 'sync', room);
        expect(reveal.view.results).toHaveLength(n);
        const finite = reveal.view.results.at(-1)!.scores;
        expect(Math.max(...finite.map((a) => a.points))).toBe(
          50 + Math.floor((40 * (size - 1)) / (Math.max(4, size) - 1)),
        );
        expect(finite.every((s) => s.points <= 100)).toBe(true);
        await overdue(room);
        const next = await act(group[0], 'sync', room);
        expect(next.view.phase).toBe(n === 5 ? 'results' : 'countdown');
      }
      const final = await act(group[0], 'sync', room);
      expect(final.view.members).toHaveLength(size);
      expect(
        (await db.query('select room_id from public.mp_player_results where room_id=$1', [room])).rows,
      ).toHaveLength(size);
      if (size === 2 || size === 8 || size === 12) expect(final.view.xp).toBe(0);
      else expect(final.view.xp).toBeGreaterThan(0);
      const after = await Promise.all(group.map((actor) => act(actor, 'sync', room)));
      expect(after.every((x) => x.view.phase === 'results')).toBe(true);
      expect(
        (
          await db.query('select xp from public.mp_player_results where room_id=$1 and user_id=$2', [
            room,
            group[0],
          ])
        ).rows,
      ).toEqual([{ xp: final.view.xp }]);
    },
    30_000,
  );
});
