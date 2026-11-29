import { randomUUID } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { normalizeAnswer, type Question } from '../lib/game/schema';
import { privateDeck } from '../lib/multiplayer/deck';

let db: PGlite;
const question: Question = {
  id: 'synthetic-rarity', version: 2, prompt: 'Name a synthetic answer.',
  category: 'Bees', difficulty: 'Beginner', rarity: 'provisional',
  source: { url: 'https://example.com/synthetic', verifiedOn: '2026-11-27' },
  answers: [
    { label: 'Hôney +', aliases: ['liquid gold'], weight: 55 },
    { label: 'Pollen', aliases: [], weight: 10 },
  ],
};
const cards = privateDeck([question]);
const card = cards[0];
const classicCard = { ...question, answers: question.answers.map(answer => ({ ...answer, key: normalizeAnswer(answer.label) })) };
const scope = 'empirical-rarity9-synthetic-fixture';

beforeAll(async () => {
  db = await PGlite.create();
  await db.exec(`create role anon; create role authenticated; create role service_role bypassrls;
    create schema auth; create table auth.users(id uuid primary key,created_at timestamptz, confirmed_at timestamptz);
    create function auth.uid() returns uuid language sql stable as 'select null::uuid';`);
  for (const file of (await readdir('supabase/migrations')).sort()) {
    await db.exec(await readFile('supabase/migrations/' + file, 'utf8'));
  }
});
afterAll(async () => db?.close());

async function scalar<T>(sql: string, params: unknown[] = []) {
  return (await db.query<{ value: T }>(sql, params)).rows[0]?.value;
}

it('keeps provisional weights under the threshold and smooths, blends, and caps mature weights', async () => {
  expect(await scalar(`select array[
    public.rarity_weight_v1(55,99,99,2),public.rarity_weight_v1(55,100,100,2),
    public.rarity_weight_v1(55,152,152,2),public.rarity_weight_v1(55,300,300,2),
    public.rarity_weight_v1(10,0,300,2),public.rarity_weight_v1(50,0,300,2)] as value`))
    .toEqual([55, 55, 60, 75, 3, 30]);
  expect(card.lookup[normalizeAnswer('Liquid GOLD')]).toBe(card.lookup[normalizeAnswer('Hôney +')]);
  expect(card.answers[0].key).toBe('honeyplus');
});

async function rankedRoom(n: number, abandoned = false) {
  const room = randomUUID();
  const players = Array.from({ length: 2 }, () => randomUUID());
  await db.query("insert into auth.users select unnest($1::uuid[]),now()-interval '20 days',now()-interval '19 days'", [players]);
  for (const [i, player] of players.entries()) {
    await db.query('insert into public.profiles(user_id,username) values($1,$2)', [player, 'rarity' + n + '_' + i]);
  }
  await db.query(`insert into public.mp_rooms(id,code,created_by,create_request,host,settings,phase,round,roster_size,deadline,mode)
    values($1,$2,$3,$1,$3,'{"rounds":1,"seconds":25}','question',1,2,now()+interval '25 seconds','ranked')`,
  [room, 'RAR7A' + 'WXYZ'[n], players[0]]);
  await db.query(`insert into public.mp_members(room_id,actor,name,guest,playing,abandoned)
    select $1,actor,'Player',false,true,ord=2 and $3
    from unnest($2::uuid[]) with ordinality p(actor,ord)`, [room, players, abandoned]);
  await db.query('insert into public.mp_rounds(room_id,number,prompt,lookup,answers) values($1,1,$2,$3,$4)',
    [room, JSON.stringify(card.prompt), JSON.stringify(card.lookup), JSON.stringify(card.answers)]);
  return { room, players };
}

async function settle(input: Awaited<ReturnType<typeof rankedRoom>>) {
  for (const [index, player] of input.players.entries()) {
    expect(await scalar(`select public.mp_action($1,false,'submit',$2,$3)->>'notice' as value`,
      [player, input.room, JSON.stringify({ round: 1, answer: normalizeAnswer(index ? 'liquid gold' : 'Hôney +') })])).toBe('accepted');
  }
  for (const [current, next] of [['question', 'reveal'], ['reveal', 'results']]) {
    await db.query("update public.mp_rooms set deadline=now()-interval '1 second' where id=$1 and phase=$2", [input.room, current]);
    expect(await scalar("select public.mp_action($1,false,'sync',$2,'{}')->'view'->>'phase' as value",
      [input.players[0], input.room])).toBe(next);
  }
}

it('collects canonical keys only from eligible settled ranked matches and preserves replay inputs after room expiry', async () => {
  const eligible = await rankedRoom(0);
  await settle(eligible);
  const matches = await scalar<{ answer_key: string; question_version: number }[]>(
    'select jsonb_agg(to_jsonb(o)) as value from public.rarity_observations o where room_id=$1', [eligible.room]);
  expect(matches).toHaveLength(2);
  expect(matches).toEqual(matches.map(match => ({ ...match, answer_key: 'honeyplus', question_version: 2 })));
  const replay = await scalar<{ rounds: object[] }>('select scoring as value from public.rarity_replays where run_id=$1', [eligible.room]);
  expect(replay.rounds).toEqual([expect.objectContaining({ question: question.id, version: 2, snapshot: 0, weight: 55, valid: 2, frequency: 2, points: 49 })]);
  await db.query('delete from public.mp_rooms where id=$1', [eligible.room]);
  expect(await scalar('select count(*)::int as value from public.rarity_replays where run_id=$1', [eligible.room])).toBe(2);

  const abandoned = await rankedRoom(1, true);
  await settle(abandoned);
  expect(await scalar('select count(*)::int as value from public.rarity_observations where room_id=$1', [abandoned.room])).toBe(0);
});

async function seedSyntheticObservations() {
  await db.query(`insert into auth.users select md5($1||i)::uuid,now()-interval '30 days',now()-interval '29 days'
    from generate_series(1,150) i`, [scope]);
  await db.query(`insert into public.profiles(user_id,username)
    select md5($1||i)::uuid,'raritytest'||i from generate_series(1,150) i`, [scope]);
  await db.query(`insert into public.rank_matches(room_id,completed_at,reason,repeat_pairs)
    select md5($1||'room'||i)::uuid,now()-make_interval(days=>i+3),
      case when i=28 then 'low_participation' else 'rated' end,0
    from generate_series(1,30) i`, [scope]);
  await db.query(`insert into public.rarity_observations(room_id,profile_id,question_id,question_version,answer_signature,answer_key,observed_at)
    select rm.room_id,md5($1||account)::uuid,$2,2,public.rarity_answer_signature($3),
      case when room >= 28 then 'pollen' else 'honeyplus' end,
      case when room=30 then now() else rm.completed_at end
    from public.rank_matches rm
    join generate_series(1,30) room on rm.room_id=md5($1||'room'||room)::uuid
    cross join lateral generate_series((room-1)*5+1,room*5) account`, [scope, question.id, JSON.stringify(card.answers)]);
  await db.query(`insert into public.rarity_observations(room_id,profile_id,question_id,question_version,answer_signature,answer_key,observed_at)
    select md5($1||'room'||27)::uuid,md5($1||account)::uuid,$2,2,public.rarity_answer_signature($3),'pollen',now()-interval '3 days'
    from generate_series(1,5) account`, [scope, question.id, JSON.stringify(card.answers)]);
  await scalar("select public.rarity_exclude_room(md5($1||'room'||29)::uuid,'coordinated_answers') as value", [scope]);
}

it('publishes eligible deduplicated samples without mutating active Classic, Daily or multiplayer scoring', async () => {
  // Synthetic data for testing only, separate from the server-submit-path test.
  await seedSyntheticObservations();
  const provisional = await scalar<number>('select public.rarity_current() as value');
  expect(provisional).toBe(0);
  const activeRoom = await rankedRoom(2);
  const classic = randomUUID();
  const newerClassic = randomUUID();
  const browserHash = 'a'.repeat(64);
  const deck = JSON.stringify(Array(7).fill(classicCard));
  await scalar('select public.classic_session_start($1,$2,null,$3) as value', [classic, browserHash, deck]);
  const today = await scalar<string>('select public.daily_challenge_clock() as value');
  const dailyDeck = JSON.stringify(Array(7).fill(card));
  expect(await scalar('select public.daily_challenge_install($1,$2) as value', [today, dailyDeck])).toBe(true);

  await db.exec('set role service_role');
  const next = await scalar<number>('select public.rarity_publish_snapshot() as value');
  await db.exec('reset role');
  expect(next).toBeGreaterThan(0);
  expect(await scalar('select answer_counts as value from public.rarity_snapshot_questions where snapshot_id=$1', [next]))
    .toEqual({ honeyplus: 135 });

  const old = await scalar<{ questions: typeof classicCard[] }>('select public.classic_session_load($1,$2) as value', [classic, browserHash]);
  expect(old.questions[0].answers[0].weight).toBe(55);
  await scalar('select public.classic_session_start($1,$2,null,$3) as value', [newerClassic, browserHash, deck]);
  const newer = await scalar<{ questions: typeof classicCard[] }>('select public.classic_session_load($1,$2) as value',
    [newerClassic, browserHash]);
  expect(newer.questions[0]).toMatchObject({ raritySnapshot: next, answers: [{ weight: 59 }, { weight: 9 }] });
  const mismatches = await scalar<{ answers: { weight: number }[] }[]>('select public.rarity_freeze_deck($1,true,$2) as value',
    [JSON.stringify([{ ...classicCard, version: 1 }, { ...classicCard, answers: [classicCard.answers[0], { ...classicCard.answers[1], key: 'other' }] }]), next]);
  expect(mismatches.map(item => item.answers.map(answer => answer.weight))).toEqual([[55, 10], [55, 10]]);
  expect(await scalar("select (deck->0->'answers'->0->>'weight')::int as value from public.daily_challenge_decks where day=$1", [today])).toBe(55);
  expect(await scalar("select (answers->0->>'weight')::int as value from public.mp_rounds where room_id=$1", [activeRoom.room])).toBe(55);
  const newerRoom = await rankedRoom(3);
  expect(await scalar("select (answers->0->>'weight')::int as value from public.mp_rounds where room_id=$1", [newerRoom.room])).toBe(59);

  const count = await scalar('select count(*)::int as value from public.rarity_snapshot_questions where snapshot_id=$1', [next]);
  for (const room of [1, 2, 3, 4, 5, 6, 7, 8]) {
    await scalar("select public.rarity_exclude_room(md5($1||'room'||$2::int)::uuid,'integrity_review') as value", [scope, room]);
  }
  const withdrawn = await scalar('select public.rarity_publish_snapshot() as value');
  expect(await scalar('select count(*)::int as value from public.rarity_snapshot_questions where snapshot_id=$1', [withdrawn])).toBe(0);
  expect(await scalar('select count(*)::int as value from public.rarity_snapshot_questions where snapshot_id=$1', [next])).toBe(count);
  expect(await scalar("select (questions->0->'answers'->0->>'weight')::int as value from public.classic_sessions where id=$1", [newerClassic])).toBe(59);
});

it('keeps observation, scoring and snapshot operations inaccessible to browsers', async () => {
  for (const role of ['anon', 'authenticated']) {
    expect(await scalar("select has_table_privilege($1,'public.rarity_observations','select') as value", [role])).toBe(false);
    expect(await scalar("select has_table_privilege($1,'public.rarity_replays','select') as value", [role])).toBe(false);
    expect(await scalar("select has_function_privilege($1,'public.rarity_publish_snapshot()','execute') as value", [role])).toBe(false);
  }
});
