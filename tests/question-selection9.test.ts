import { randomUUID } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { privateDeck } from '../lib/multiplayer/deck';
import { generateDailyDeck } from '../lib/server/daily-questions';
import { chooseBank, sampleQuestions } from '../lib/server/question-repository';
import { eligibleQuestions, loadSelectionQuestions } from '../lib/server/question-selection';
import { seedQuestions } from '../lib/server/questions';
import { questionChecksum } from '../lib/wiki/question-lifecycle';

vi.mock('server-only', () => ({}));

it('excludes recent exposures when feasible and reuses the least repeated cards only on shortage', () => {
  const [recentlyRepeated, recentlySeen, ...fresh] = seedQuestions;
  const recent = [recentlyRepeated.id, recentlySeen.id, recentlyRepeated.id];
  const sample = (count: number) => sampleQuestions(seedQuestions, count, {}, () => 0, recent);
  expect(new Set(sample(fresh.length).map(question => question.id))).toEqual(new Set(fresh.map(question => question.id)));
  expect(sample(fresh.length + 1).at(-1)?.id).toBe(recentlySeen.id);
  const preferred = sampleQuestions(seedQuestions, 1, { category: recentlyRepeated.category, difficulty: 'Beginner' }, () => 0, recent);
  expect(preferred[0].id).toBe(recentlyRepeated.id);
});

it('uses published checksums, selects only the current revision, and blocks rated and Daily fallback cards', () => {
  const [old, ...rest] = seedQuestions;
  const current = { ...old, version: 2, quality: { rankedEligible: true, dailyEligible: false } };
  const bank = { source: 'wiki' as const, questions: [current, old, ...rest] };
  const record = { state: 'published' as const, version: 2, checksum: questionChecksum(current), rankedEligible: true, dailyEligible: true };
  const published = { [old.id]: record };
  expect(eligibleQuestions(bank, 'ranked', published).filter(question => question.id === old.id)).toEqual([current]);
  expect(eligibleQuestions(bank, 'daily', published).some(question => question.id === old.id)).toBe(false);
  expect(eligibleQuestions(bank, 'ranked', { [old.id]: { ...record, rankedEligible: false } }).some(question => question.id === old.id)).toBe(false);
  expect(eligibleQuestions(bank, 'standard', { [old.id]: { ...record, version: 1 } }).find(question => question.id === old.id)?.version).toBe(1);
  expect(eligibleQuestions(bank, 'standard', { [old.id]: { ...record, version: 3 } }).some(question => question.id === old.id)).toBe(false);
  expect(eligibleQuestions(bank, 'standard', { [old.id]: { ...record, checksum: 'a'.repeat(64) } }).some(question => question.id === old.id)).toBe(false);
  expect(eligibleQuestions(bank, 'practice', { [old.id]: { ...record, state: 'deprecated' } }).some(question => question.id === old.id)).toBe(false);
  expect(eligibleQuestions(bank, 'practice', {}, new Set([old.id])).some(question => question.id === old.id)).toBe(false);
  expect(eligibleQuestions({ ...bank, source: 'seed' }, 'ranked')).toEqual([]);
  expect(eligibleQuestions({ ...bank, source: 'seed' }, 'daily')).toEqual([]);
});

it('applies the configured retirement list during new selections and fails if hosted policy is unavailable', async () => {
  const bank = { source: 'seed' as const, questions: seedQuestions };
  vi.stubEnv('BUZZILLION_RETIRED_QUESTIONS', [seedQuestions[0].id, seedQuestions[1].id].join(', '));
  try {
    expect(await loadSelectionQuestions(null, 'standard', bank)).toHaveLength(seedQuestions.length - 2);
  } finally {
    vi.unstubAllEnvs();
  }
  const db = { rpc: async () => ({ data: null, error: { code: 'unavailable' } }) } as unknown as Parameters<typeof loadSelectionQuestions>[0];
  await expect(loadSelectionQuestions(db, 'standard', bank)).rejects.toThrow('Question publication policy is unavailable');
});

it('applies competitive quality thresholds to the deployed legacy release while a newer release is staged', async () => {
  const snapshot = JSON.parse(await readFile('data/wiki/questions.v1.json', 'utf8'));
  const bank = chooseBank(snapshot, Date.parse(snapshot.asOf));
  const ranked = eligibleQuestions(bank, 'ranked');
  const daily = eligibleQuestions(bank, 'daily');
  expect(ranked.length).toBeGreaterThan(7);
  expect(daily.length).toBeGreaterThan(ranked.length);
  expect(daily.length).toBeLessThan(bank.questions.length);
  expect(ranked.every(question => question.quality?.versionSensitivity === 'stable' && question.answers.length >= 3)).toBe(true);
});

it('uses the secret and recent Daily cards while keeping the pinned version private', () => {
  const questions = seedQuestions.map(question => ({ ...question, version: 3 }));
  const recent = questions.slice(0, 5).map(question => question.id);
  const deck = generateDailyDeck(questions, '2026-11-29', 'server-only-fixture-key-for-selection', recent);
  expect(deck).toHaveLength(7);
  for (const card of deck) {
    expect(recent).not.toContain(card.prompt.id);
    expect(card.questionVersion).toBe(3);
    expect(card.prompt).not.toHaveProperty('questionVersion');
    expect(card.prompt).not.toHaveProperty('answers');
  }
});

let db: PGlite;
beforeAll(async () => {
  db = await PGlite.create();
  await db.exec(`create role anon; create role authenticated; create role service_role bypassrls;
    create schema auth; create table auth.users(id uuid primary key);
    create function auth.uid() returns uuid language sql stable as 'select null::uuid';`);
  for (const file of (await readdir('supabase/migrations')).sort()) {
    await db.exec(await readFile('supabase/migrations/' + file, 'utf8'));
  }
});
afterAll(async () => db?.close());

it('uses question history from the authenticated offer roster and preserves one private version snapshot', async () => {
  const actor = randomUUID();
  const peer = randomUUID();
  const stranger = randomUUID();
  const previous = randomUUID();
  const offer = randomUUID();
  const [seen, hidden, older] = privateDeck(seedQuestions.slice(0, 3).map(question => ({ ...question, version: 4 })));
  await db.query('insert into auth.users values ($1),($2),($3)', [actor, peer, stranger]);
  await db.query(`insert into public.mp_rooms(id,code,created_by,create_request,host,settings,phase,round,mode)
    values ($1,'BUZZ92',$2,$1,$2,'{}','question',1,'casual')`, [previous, peer]);
  await db.query(`insert into public.mp_members(room_id,actor,name,guest,playing) values($1,$2,'Peer',false,true)`, [previous, peer]);
  for (const [index, card] of [seen, hidden].entries()) {
    await db.query('insert into public.mp_rounds(room_id,number,prompt,lookup,answers) values($1,$2,$3,$4,$5)',
      [previous, index + 1, JSON.stringify(card.prompt), JSON.stringify(card.lookup), JSON.stringify(card.answers)]);
  }
  await db.query(`insert into public.queue_offers(id,mode,expires_at,size) values ($1,'ranked',now()+interval '10 seconds',2)`, [offer]);
  await db.query(`insert into public.queue_entries(actor,mode,name,guest,joined_at,seen_at,offer)
    values ($1,'ranked','Actor',false,now(),now(),$3),($2,'ranked','Peer',false,now(),now(),$3)`, [actor, peer, offer]);
  const context = (id: string) => db.query<{ value: { mode: string; recent: string[] } | null }>(
    'select public.question_selection_context($1,$2,null) as value', [id, offer]);
  expect((await context(actor)).rows[0].value).toEqual({ mode: 'ranked', recent: [seen.prompt.id] });
  expect((await context(stranger)).rows[0].value).toBeNull();
  expect((await db.query('select question_version,lookup from public.mp_rounds where room_id=$1 and number=1', [previous])).rows[0])
    .toEqual({ question_version: 4, lookup: Object.fromEntries(Object.entries(seen.lookup).filter(([key]) => key !== '_questionVersion')) });

  const day = '2026-11-29';
  await db.query(`insert into public.daily_challenge_decks(day,deck) values ($1::date-1,$2),($1::date,$3),($1::date-4,$4)`,
    [day, JSON.stringify(Array(7).fill(seen)), JSON.stringify(Array(7).fill(hidden)), JSON.stringify(Array(7).fill(older))]);
  const { rows } = await db.query<{ ids: string[] }>('select public.daily_recent_question_ids($1) ids', [day]);
  expect(new Set(rows[0].ids)).toEqual(new Set([seen.prompt.id]));
  for (const role of ['anon', 'authenticated']) {
    const grants = await db.query<{ allowed: boolean }>(`select has_function_privilege($1,'public.question_selection_context(uuid,uuid,uuid)','execute') allowed`, [role]);
    expect(grants.rows[0].allowed).toBe(false);
  }
});
