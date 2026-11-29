import { createHash, randomUUID } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
import { afterAll, afterEach, beforeAll, expect, it, vi } from 'vitest';
import { summarizeMatch } from '../lib/account/progression';
import { ROUND_COUNT, ROUND_MS, type PublicGame } from '../lib/game/engine';
import {
  createClassicSession, localClassic, readClassicBrowser, saveClassicSession, signClassicBrowser, updateClassicSession,
} from '../lib/server/sessions';
import { seedQuestions } from '../lib/server/questions';

vi.mock('server-only', () => ({}));

let db: PGlite;
const fixtureBank = seedQuestions.slice(0, ROUND_COUNT);
const repository = { sample: async () => fixtureBank };
type Db = NonNullable<Parameters<typeof createClassicSession>[0]>;

beforeAll(async () => {
  db = await PGlite.create();
  await db.exec(`create role anon; create role authenticated; create role service_role bypassrls;
    create schema auth; create table auth.users(id uuid primary key);
    create function auth.uid() returns uuid language sql stable as 'select null::uuid';`);
  for (const name of (await readdir('supabase/migrations')).sort()) {
    await db.exec(await readFile('supabase/migrations/' + name, 'utf8'));
  }
  await db.exec('set role service_role');
});
afterAll(async () => db?.close());
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

async function query<T>(sql: string, args: unknown[] = []) {
  return (await db.query<{ value: T }>(sql, args)).rows[0]?.value;
}

function gateway(advanceLoadClockMs = 0): Db {
  return {
    async rpc(name: string, args: Record<string, unknown>) {
      const params = Object.values(args).map(value =>
        value && typeof value === 'object' ? JSON.stringify(value) : value);
      const sql = 'select public.' + name + '(' + params.map((_, i) => '$' + (i+1)).join(',') + ') as value';
      try {
        const data = await query<Record<string, unknown> | null>(sql, params);
        if (name === 'classic_session_load' && data && typeof data.serverNow === 'number') {
          data.serverNow += advanceLoadClockMs;
        }
        return { data, error: null };
      } catch (error) {
        return { data: null, error };
      }
    },
  } as unknown as Db;
}

async function player(username: string) {
  const id = randomUUID();
  await db.exec('reset role');
  try {
    await db.query('insert into auth.users values($1)', [id]);
    await db.query('insert into public.profiles(user_id,username) values($1,$2)', [id, username]);
  } finally {
    await db.exec('set role service_role');
  }
  return id;
}

it('preserves a guest game across stateless gateways, binds browser tokens and ignores stale revisions', async () => {
  const browser = randomUUID();
  const first = (await createClassicSession(gateway(), {}, { browser, userId: null }, repository))!;
  expect(first).toMatchObject({ phase: 'question', question: { id: fixtureBank[0].id }, revision: 0, rounds: [] });
  expect(first.deadline - first.serverNow).toBe(ROUND_MS);
  expect(JSON.stringify(first)).not.toContain(fixtureBank[0].answers[0].label);
  expect(await updateClassicSession(gateway(), first.id, randomUUID(), 0, { type: 'skip' })).toBeNull();

  const results = await Promise.all([
    updateClassicSession(gateway(), first.id, browser, 0, { type: 'submit', answer: fixtureBank[0].answers[0].label }),
    updateClassicSession(gateway(), first.id, browser, 0, { type: 'submit', answer: fixtureBank[0].answers[0].label }),
  ]);
  const [a, b] = results;
  expect(a?.view.rounds).toEqual(b?.view.rounds);
  expect(a?.view).toMatchObject({ phase: 'reveal', revision: 1, attempts: 0 });
  expect(a?.view.rounds[0]).toMatchObject({ outcome: 'correct', attempts: 1 });
  expect(a?.view.rounds[0].answers).toHaveLength(fixtureBank[0].answers.length);
  expect(JSON.stringify(a)).not.toContain(fixtureBank[1].prompt);
  const next = await updateClassicSession(gateway(), first.id, browser, 1, { type: 'next' });
  expect(next?.view).toMatchObject({ phase: 'question', index: 1, revision: 2, question: { id: fixtureBank[1].id } });
  const stale = await updateClassicSession(gateway(), first.id, browser, 1, { type: 'skip' });
  expect(stale?.view).toMatchObject({ phase: 'question', index: 1, revision: 2 });
});

it('uses database time when accepting answers and expires and cleans abandoned sessions', async () => {
  const browser = randomUUID();
  const first = (await createClassicSession(gateway(), {}, { browser, userId: null }, repository))!;
  expect(Date.now()).toBeLessThan(first.deadline);
  const missed = await updateClassicSession(gateway(ROUND_MS), first.id, browser, first.revision,
    { type: 'submit', answer: fixtureBank[0].answers[0].label });
  expect(missed?.view.rounds[0]).toMatchObject({ outcome: 'timeout', points: 0, attempts: 0 });
  expect(missed?.view.serverNow).toBeGreaterThan(0);

  await db.query(`update public.classic_sessions set started_at=clock_timestamp()-interval '2 hours',
    expires_at=clock_timestamp()-interval '1 second' where id=$1`, [first.id]);
  expect(await updateClassicSession(gateway(), first.id, browser, 1, { type: 'next' })).toBeNull();
  await createClassicSession(gateway(), {}, { browser, userId: null }, repository);
  expect(await query<boolean>('select exists(select 1 from public.classic_sessions where id=$1) value', [first.id])).toBe(false);

  const hardLimit = (await createClassicSession(gateway(), {}, { browser, userId: null }, repository))!;
  await db.query(`update public.classic_sessions set started_at=clock_timestamp()-interval '23 hours 59 minutes',
    expires_at=clock_timestamp()+interval '30 seconds' where id=$1`, [hardLimit.id]);
  await updateClassicSession(gateway(), hardLimit.id, browser, 0, { type: 'timeout' });
  expect(await query<boolean>(`select expires_at=started_at+interval '24 hours' value from public.classic_sessions
    where id=$1`, [hardLimit.id])).toBe(true);
});

it('verifies account ownership, saves a pending result exactly once across gateways and cascades on account deletion', async () => {
  const owner = await player('classic_owner');
  const another = await player('classic_visitor');
  const browser = randomUUID();
  let game: PublicGame = (await createClassicSession(gateway(), {}, { browser, userId: owner }, repository))!;
  const id = game.id;
  for (const question of fixtureBank) {
    const reveal = await updateClassicSession(gateway(), id, browser, game.revision,
      { type: 'submit', answer: question.answers[0].label });
    expect(reveal?.userId).toBe(owner);
    game = (await updateClassicSession(gateway(), id, browser, reveal!.view.revision, { type: 'next' }))!.view;
  }
  expect(game.phase).toBe('results');
  expect(await saveClassicSession(gateway(), id, randomUUID(), owner, game)).toBeNull();
  expect(await saveClassicSession(gateway(), id, browser, another, game)).toBeNull();

  const summary = summarizeMatch(game.rounds);
  const hash = createHash('sha256').update(browser).digest('hex');
  const badRecord = await gateway().rpc('classic_session_save', {
    p_id: id, p_browser_hash: hash, p_user: owner, p_summary: { ...summary, correct: 1 },
  });
  expect(badRecord.error).toBeTruthy();
  expect(await query<boolean>('select awards is null value from public.classic_sessions where id=$1', [id])).toBe(true);

  const receipts = await Promise.all(Array.from({ length: 5 }, () => saveClassicSession(gateway(), id, browser, owner, game)));
  expect(receipts[0]).toEqual(expect.arrayContaining(['first-flight', 'perfect-hive']));
  expect(receipts.every(awards => JSON.stringify(awards) === JSON.stringify(receipts[0]))).toBe(true);
  expect(await query<number>('select count(*)::int value from public.player_matches where id=$1 and user_id=$2', [id, owner])).toBe(1);
  expect(await query<number>('select count(*)::int value from public.p7_game_events where user_id=$1 and mode=\'classic\'', [owner])).toBe(1);
  await db.exec('reset role');
  try {
    await db.query('delete from auth.users where id=$1', [owner]);
  } finally {
    await db.exec('set role service_role');
  }
  expect(await updateClassicSession(gateway(), id, browser, game.revision, { type: 'next' })).toBeNull();
  expect(await query<boolean>('select exists(select 1 from public.player_matches where id=$1) value', [id])).toBe(false);
});

it('keeps session functions, raw deck and browser hash service-only', async () => {
  expect(await query<boolean>("select relrowsecurity value from pg_class where oid='public.classic_sessions'::regclass")).toBe(true);
  for (const role of ['anon', 'authenticated']) {
    expect(await query<boolean>("select has_table_privilege($1,'public.classic_sessions','select') value", [role])).toBe(false);
    expect(await query<number>(`select count(*)::int value from pg_proc p where
      p.proname like 'classic_session_%' and has_function_privilege($1,p.oid,'execute')`, [role])).toBe(0);
  }
});

it('rejects unsigned or tampered configured browser tokens and permits only intentionally blank local guest mode', () => {
  const browser = randomUUID();
  const secret = 'database-service-secret';
  const signed = signClassicBrowser(browser, secret);
  expect(readClassicBrowser(signed, secret)).toBe(browser);
  expect(readClassicBrowser(browser, secret)).toBeUndefined();
  expect(readClassicBrowser(signClassicBrowser(randomUUID(), secret).split('.')[0] + '.' + signed.split('.')[1], secret)).toBeUndefined();
  expect(readClassicBrowser(signed, 'other-key')).toBeUndefined();
  expect(readClassicBrowser(signed)).toBeUndefined();
  expect(readClassicBrowser(browser)).toBe(browser);

  for (const variable of ['VERCEL','VERCEL_ENV','SUPABASE_URL','SUPABASE_PUBLISHABLE_KEY','SUPABASE_SERVICE_ROLE_KEY',
    'BUZZILLION_APP_ORIGIN']) vi.stubEnv(variable, undefined);
  const local = new Request('http://127.0.0.1:3000/api/classic');
  expect(localClassic(local)).toBe(true);
  expect(localClassic(new Request('https://hive.example/api/classic'))).toBe(false);
  vi.stubEnv('SUPABASE_URL', 'https://db.example');
  expect(localClassic(local)).toBe(false);
  vi.stubEnv('SUPABASE_URL', undefined);
  vi.stubEnv('VERCEL', '1');
  expect(localClassic(local)).toBe(false);
});
