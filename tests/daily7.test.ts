import { randomUUID } from 'node:crypto';
import { PGlite } from '@electric-sql/pglite';
import { readdir, readFile } from 'node:fs/promises';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { dailyCommand, dailyShareText, type DailyAttempt, type DailyOverview } from '../lib/daily/contracts';
import wiki from '../data/wiki/questions.v1.json';
import { questionBankSchema } from '../lib/game/schema';
import { generateDailyDeck, generateDailyPractice } from '../lib/server/daily-questions';
import { seedQuestions } from '../lib/server/questions';

const seed = 'a-long-secret-only-available-on-the-server';
const firstDay = '2026-11-29';
const nextDay = '2026-11-30';

it('builds seven unique, secret-seeded rounds independent of bank order, with disjoint practice using validated banks', () => {
  const questions = questionBankSchema.parse(wiki.questions);
  const deck = generateDailyDeck(questions, firstDay, seed);
  const ids = deck.map(round => round.prompt.id);
  expect(new Set(ids).size).toBe(7);
  expect(generateDailyDeck([...questions].reverse(), firstDay, seed)).toEqual(deck);
  expect(generateDailyDeck(questions, nextDay, seed)).not.toEqual(deck);
  expect(generateDailyDeck(questions, firstDay, seed + 'another')).not.toEqual(deck);
  const practice = generateDailyPractice(questions, ids);
  expect(new Set(practice?.map(round => round.prompt.id)).size).toBe(7);
  expect(practice?.some(round => ids.includes(round.prompt.id))).toBe(false);
  expect(generateDailyPractice(seedQuestions, ids)).toHaveLength(7);
  expect(generateDailyPractice(seedQuestions, seedQuestions.slice(0, 7).map(question => question.id))).toBeNull();
});

it('rejects client-supplied scores, deadlines and invalid rounds, and shares only public result facts', () => {
  const command = { action: 'submit', attemptId: randomUUID(), round: 1, answer: 'Honey' };
  expect(dailyCommand.safeParse(command).success).toBe(true);
  expect(dailyCommand.safeParse({ ...command, score: 99, deadline: 999 }).success).toBe(false);
  expect(dailyCommand.safeParse({ ...command, round: 8 }).success).toBe(false);
  expect(dailyCommand.safeParse({ action: 'official', requestId: randomUUID() }).success).toBe(false);
  const result = { day: firstDay, score: 422, correct: 6, rounds: 7, prompt: 'private' };
  expect(dailyShareText(result, 'https://example.test/daily')).toBe(
    'Buzzillion Daily Challenge · 2026-11-29 UTC\n422 pts · 6/7 correct\nhttps://example.test/daily',
  );
});

let db: PGlite;
const bank = (prefix: string) => Array.from({ length: 7 }, (_, i) => ({
  prompt: { id: prefix + i, prompt: prefix + ' prompt ' + (i + 1), category: 'Bees', difficulty: 'Beginner' },
  lookup: { honey: 0, alias: 0, pollen: 1 },
  answers: [{ label: 'Honey', weight: 10 }, { label: 'Pollen', weight: 71 }],
}));
const deck = bank('locked');
const practice = bank('practice');
const encoded = JSON.stringify(deck);
const play = (
  user: string | null, action: string,
  opts: { day?: string; guest?: string; attempt?: string; round?: number; answer?: string; nonce?: string; deck?: typeof deck } = {},
) => one<{ attempt?: DailyAttempt; error?: string }>(
  'select public.daily_challenge_play($1,$2,$3,$4,$5,$6,$7,$8,$9) value',
  [user, opts.guest ?? null, opts.day ?? null, action, opts.attempt ?? null, opts.round ?? null,
    opts.answer ?? null, opts.nonce ?? null, opts.deck ? JSON.stringify(opts.deck) : null],
);
const overview = (id: string | null, day = firstDay, guest: string | null = null) =>
  one<DailyOverview>('select public.daily_challenge_overview($1,$2,$3) value', [id, guest, day]);
async function one<T>(query: string, args: unknown[] = []) {
  return (await db.query<{ value: T }>(query, args)).rows[0].value;
}
const install = (day = firstDay, candidate = deck) => one<boolean>(
  'select public.daily_challenge_install($1,$2) value', [day, JSON.stringify(candidate)],
);
async function clock(iso: string) {
  await db.query('update test_clock set time=$1', [iso]);
}
async function player(username: string, visibility = 'private') {
  const id = randomUUID();
  await db.query('insert into auth.users values($1)', [id]);
  await db.query('insert into public.profiles(user_id,username,visibility) values($1,$2,$3)', [id, username, visibility]);
  return id;
}
async function official(user: string, day = firstDay) {
  return (await play(user, 'official', { day, nonce: randomUUID() })).attempt!;
}
async function finish(user: string | null, id: string, start = 1, answer = 'alias', guest?: string, end = 7) {
  for (let round = start; round <= end; round++) {
    if (round !== start) await play(user, 'next', { attempt: id, round: round - 1, guest });
    await play(user, 'submit', { attempt: id, round, answer, guest });
  }
}

beforeAll(async () => {
  db = await PGlite.create();
  await db.exec(`create role anon; create role authenticated; create role service_role bypassrls;
    create schema auth; create table auth.users(id uuid primary key);
    create function auth.uid() returns uuid language sql stable as 'select null::uuid';`);
  for (const name of (await readdir('supabase/migrations')).sort()) {
    await db.exec(await readFile('supabase/migrations/' + name, 'utf8'));
  }
  await db.exec(`create table test_clock(time timestamptz not null,season_time timestamptz);
    insert into test_clock values ('2026-11-29T00:00:00Z');
    grant select on public.test_clock to service_role;
    create or replace function public.daily_challenge_time() returns timestamptz
    language sql volatile set search_path='' as 'select time from public.test_clock';
    create or replace function public.season_begin_settlement() returns timestamptz
    language plpgsql set search_path='' as $$
    declare t timestamptz;
    begin
      select coalesce(season_time,time) into t from public.test_clock;
      perform public.season_maintain(t);
      return t;
    end;
    $$;`);
}, 30_000);
afterAll(async () => db?.close());

it('snapshots one deck per UTC day and makes both tables and every gameplay RPC service-only', async () => {
  await db.exec("set timezone='America/Los_Angeles'");
  expect(await one('select public.daily_challenge_clock() value')).toBe(firstDay);
  expect(await one('select public.daily_challenge_install($1,$2) value', [nextDay, encoded])).toBe(false);
  expect(await Promise.all([
    one('select public.daily_challenge_install($1,$2) value', [firstDay, encoded]),
    one('select public.daily_challenge_install($1,$2) value', [firstDay, JSON.stringify(bank('changed'))]),
  ])).toEqual([true, true]);
  expect(await one('select deck value from public.daily_challenge_decks where day=$1', [firstDay])).toEqual(deck);
  for (const role of ['anon', 'authenticated']) {
    for (const table of ['daily_challenge_decks', 'daily_challenge_attempts']) {
      expect(await one('select has_table_privilege($1,$2,\'select\') value', [role, 'public.' + table])).toBe(false);
      expect(await one('select relrowsecurity value from pg_class where oid=$1::regclass', ['public.' + table])).toBe(true);
    }
    expect(await one(`select count(*)::int value from pg_proc p
      where p.proname like 'daily_challenge_%' and has_function_privilege($1,p.oid,'execute')`, [role])).toBe(0);
  }
  await db.exec("set timezone='UTC'; set role service_role");
  expect((await overview(null)).day).toBe(firstDay);
  await db.exec('reset role');
});

it('locks starts across devices, accepts one command per round, never leaks answer or later prompts, and settles exactly once', async () => {
  await install();
  const user = await player('daily_public', 'public');
  const visitor = await player('daily_private');
  expect(await play(null, 'official', { day: firstDay, nonce: randomUUID() })).toEqual({ error: 'sign_in' });
  expect(await play(randomUUID(), 'official', { day: firstDay, nonce: randomUUID() })).toEqual({ error: 'profile' });
  expect(await play(visitor, 'practice', { day: firstDay, nonce: randomUUID(), deck: practice })).toEqual({ error: 'official_first' });
  const [first, retry, other] = await Promise.all([official(user), official(user), official(visitor)]);
  expect(first.id).toBe(retry.id);
  expect(first.deadline).toBe(retry.deadline);
  expect(first.prompt).toEqual(other.prompt);
  expect(first.prompt).toEqual({ category: 'Bees', difficulty: 'Beginner', text: 'locked prompt 1' });
  expect(JSON.stringify(first)).not.toMatch(/honey|pollen|lookup|answer|prompt 2/i);
  expect((await overview(user)).official?.id).toBe(first.id);
  expect(await play(visitor, 'sync', { attempt: first.id })).toEqual({ error: 'missing' });

  const [answer, replay] = await Promise.all([
    play(user, 'submit', { attempt: first.id, round: 1, answer: 'alias' }),
    play(user, 'submit', { attempt: first.id, round: 1, answer: 'pollen' }),
  ]);
  expect(answer).toEqual(replay);
  expect(answer.attempt).toMatchObject({ phase: 'reveal', prompt: null, score: 91, correct: 1, results: [{ outcome: 'correct', points: 91 }] });
  const race = await Promise.all([
    play(user, 'next', { attempt: first.id, round: 1 }),
    play(user, 'next', { attempt: first.id, round: 1 }),
  ]);
  expect(race.map(packet => packet.attempt?.round)).toEqual([2, 2]);
  expect((await play(user, 'submit', { attempt: first.id, round: 1, answer: 'alias' })).attempt?.score).toBe(91);
  await finish(user, first.id, 2, 'alias', undefined, 6);
  await play(user, 'next', { attempt: first.id, round: 6 });
  const final = await Promise.all(Array.from({ length: 3 }, () =>
    play(user, 'submit', { attempt: first.id, round: 7, answer: 'alias' }),
  ));
  expect(final.map(packet => packet.attempt?.phase)).toEqual(['complete', 'complete', 'complete']);
  await finish(visitor, other.id, 1, 'wrong');

  expect((await official(user)).phase).toBe('complete');
  expect((await play(user, 'submit', { attempt: first.id, round: 7, answer: 'alias' })).attempt?.score).toBe(637);
  expect(await one('select count(*)::int value from public.p7_game_events where user_id=$1', [user])).toBe(1);
  expect(await one('select facts value from public.p7_game_events where user_id=$1', [user])).toEqual({
    score: 637, correct: 7, rounds: 7, rare: 7, streak: 7, categories: { Bees: 7 }, abilities: 0, officialDay: firstDay,
  });
  expect(await one('select facts->\'correct\' value from public.p7_game_events where user_id=$1', [visitor])).toBe(0);
  const privateOverview = await overview(visitor);
  expect(privateOverview).toMatchObject({ streak: 1, rank: 2, official: { phase: 'complete', score: 0 } });
  expect(privateOverview.leaderboard).toEqual([{ rank: 1, username: 'daily_public', score: 637, correct: 7 }]);
  expect((await overview(null)).official).toBeNull();
  expect((await overview(null)).rank).toBeNull();
});

it('allows repeat guest and account practice with no public result, keeps browser ownership, and rejects official cards', async () => {
  await install();
  const startingLeaderboard = (await overview(null)).leaderboard;
  const guest = randomUUID();
  const nonce = randomUUID();
  expect(await play(null, 'practice', { guest, day: firstDay, nonce, deck })).toEqual({ error: 'deck' });
  const start = async (request: string) => (await play(null, 'practice', { guest, day: firstDay, nonce: request, deck: practice })).attempt!;
  const first = await start(nonce);
  expect(first).toMatchObject({ kind: 'practice', phase: 'question' });
  expect((await start(randomUUID())).id).toBe(first.id);
  expect((await overview(null, firstDay, guest)).practice?.id).toBe(first.id);
  expect(await play(null, 'sync', { guest: randomUUID(), attempt: first.id })).toEqual({ error: 'missing' });
  await finish(null, first.id, 1, 'alias', guest);
  expect((await start(nonce)).phase).toBe('complete');
  expect((await start(randomUUID())).id).not.toBe(first.id);

  const user = await player('daily_practice');
  const result = await official(user);
  await finish(user, result.id);
  const accountPractice = await play(user, 'practice', { day: firstDay, nonce: randomUUID(), deck: practice });
  expect(accountPractice.attempt?.kind).toBe('practice');
  await finish(user, accountPractice.attempt!.id);
  expect(await one('select count(*)::int value from public.p7_game_events where user_id=$1', [user])).toBe(1);
  expect((await overview(null)).leaderboard).toEqual(startingLeaderboard);
});

it('enforces the exact stored deadline and UTC rollover, retains official history, and extends only consecutive completions', async () => {
  await install();
  const user = await player('daily_streak');
  const result = await official(user);
  await finish(user, result.id);
  await clock('2026-11-29T23:59:10Z');
  const waiting = await player('daily_waiting');
  const finalRound = await official(waiting);
  await finish(waiting, finalRound.id, 1, 'alias', undefined, 6);
  await play(waiting, 'next', { attempt: finalRound.id, round: 6 });
  await db.exec(`update public.season_periods set starts_at='2026-11-30T00:00:00Z',ends_at='2026-12-01T00:00:00Z';
    update test_clock set season_time='2026-11-30T00:00:00Z';`);
  const settled = await play(waiting, 'submit', { attempt: finalRound.id, round: 7, answer: 'alias' });
  expect(settled.attempt).toMatchObject({ phase: 'complete', day: firstDay, score: 637 });
  expect(await one(`select count(*)::int value from public.daily_challenge_attempts
    where user_id=$1 and day=$2 and (completed_at at time zone 'UTC')::date=day`, [waiting, firstDay])).toBe(1);
  expect(await one(`select count(*)::int value from public.p7_game_events
    where user_id=$1 and facts->>'officialDay'=$2 and (completed_at at time zone 'UTC')::date=$3::date`,
  [waiting, firstDay, nextDay])).toBe(1);
  expect(await one(`select count(*)::int value from public.season_xp_events
    where user_id=$1 and event_key=$2 and (occurred_at at time zone 'UTC')::date=$3::date and xp=30`,
  [waiting, 'daily:' + finalRound.id, nextDay])).toBe(1);
  await db.query('update test_clock set season_time=null');
  const stale = await player('daily_expired');
  const active = await official(stale);
  await clock('2026-11-29T23:59:35Z');
  const expiredAnswer = await play(stale, 'submit', { attempt: active.id, round: 1, answer: 'alias' });
  expect(expiredAnswer.attempt).toMatchObject({ phase: 'reveal', results: [{ outcome: 'timeout', points: 0 }] });
  await clock('2026-11-29T23:59:55Z');
  const nearReset = await play(stale, 'next', { attempt: active.id, round: 1 });
  expect(nearReset.attempt?.deadline).toBe('2026-11-30T00:00:00+00:00');
  await clock('2026-11-30T00:00:00Z');
  expect(await one('select public.daily_challenge_clock() value')).toBe(nextDay);
  expect(await one('select public.daily_challenge_install($1,$2) value', [nextDay, JSON.stringify(bank('tomorrow'))])).toBe(true);
  expect(await play(stale, 'official', { day: firstDay, nonce: randomUUID() })).toEqual({ error: 'rollover' });
  expect((await play(stale, 'submit', { attempt: active.id, round: 2, answer: 'alias' })).attempt)
    .toMatchObject({ phase: 'expired', prompt: null, deadline: null });
  expect((await official(stale, nextDay)).id).not.toBe(active.id);
  expect(await one('select count(*)::int value from public.daily_challenge_attempts where kind=\'practice\' and day=$1', [firstDay])).toBe(0);

  expect((await overview(user, nextDay)).streak).toBe(1);
  const newAttempt = await official(user, nextDay);
  expect(newAttempt.prompt?.text).toBe('tomorrow prompt 1');
  await finish(user, newAttempt.id);
  expect((await overview(user, nextDay)).streak).toBe(2);
  await clock('2026-12-02T00:00:00Z');
  expect((await overview(user, '2026-12-02')).streak).toBe(0);
  expect(await one('select count(*)::int value from public.daily_challenge_attempts where user_id=$1 and kind=\'official\'', [user])).toBe(2);
  await db.query('delete from auth.users where id=$1', [user]);
  expect(await one('select count(*)::int value from public.daily_challenge_attempts where user_id=$1', [user])).toBe(0);
});
