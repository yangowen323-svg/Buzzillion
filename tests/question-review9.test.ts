import { createHash, randomUUID } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, expect, it } from 'vitest';

let db: PGlite;
const reviewer = randomUUID();
const publisher = randomUUID();
const player = randomUUID();
const origin = 'https://beta.example.test';
const cardId = 'review-card';
const checksum = (value: string) => createHash('sha256').update(value).digest('hex');

beforeAll(async () => {
  db = await PGlite.create();
  await db.exec("create role anon; create role authenticated; create role service_role bypassrls; create schema auth; create table auth.users(id uuid primary key); create function auth.uid() returns uuid language sql stable as 'select null::uuid';");
  for (const file of (await readdir('supabase/migrations')).filter(name => name <= '20261128001450_question_selection.sql').sort()) {
    await db.exec(await readFile(`supabase/migrations/${file}`, 'utf8'));
  }
  await db.query('insert into auth.users values($1),($2),($3)', [reviewer, publisher, player]);
  await db.query('insert into public.season_admins values($1),($2)', [reviewer, publisher]);
  await db.query("insert into public.profiles(user_id,username) values($1,'fixture_player')", [player]);
});
afterAll(async () => db?.close());

async function scalar<T>(sql: string, values: unknown[] = []) {
  return (await db.query<{ value: T }>(sql, values)).rows[0].value;
}
const review = (actor: string, action: string, data: object) => scalar<Record<string, unknown>>(
  'select public.question_review_admin($1,$2,$3::jsonb) as value', [actor, action, JSON.stringify(data)],
);
const policy = () => scalar<Record<string, object>>('select public.question_play_policy() as value');

it('requires reviewer and publisher controls while freezing historical version identities', async () => {
  const v1 = { id: cardId, version: 1, checksum: checksum('v1'), rankedEligible: true };
  const v2 = { id: cardId, version: 2, checksum: checksum('v2') };
  const transition = (expected: string, state: string, extras = {}, actor = reviewer) => review(actor, 'transition', {
    ...v2, expected, state, note: 'Checked evidence and answer set.', ...extras,
  });
  await expect(review(player, 'list', {})).rejects.toMatchObject({ code: '42501' });
  await expect(review(reviewer, 'track', { ...v1, approvedBaseline: true })).resolves.toEqual({ state: 'published' });
  await expect(review(reviewer, 'track', { ...v2, approvedBaseline: true })).resolves.toEqual({ state: 'draft' });
  expect((await policy())[cardId]).toMatchObject({ state: 'published', version: 1, rankedEligible: true });
  await expect(review(reviewer, 'track', { ...v1, checksum: checksum('edited') })).resolves.toEqual({ error: 'conflict' });
  await expect(transition('draft', 'published')).rejects.toMatchObject({ code: '22023' });
  await expect(transition('draft', 'under_review')).resolves.toEqual({ state: 'under_review' });
  await expect(transition('under_review', 'verified')).rejects.toMatchObject({ code: '22023' });
  await expect(transition('under_review', 'verified', { qualityConfirmed: true })).resolves.toEqual({ state: 'verified' });
  await expect(transition('verified', 'published', {}, publisher)).rejects.toMatchObject({ code: '22023' });
  await expect(transition('verified', 'published', { requiresSecondReviewer: true, releaseApproved: true }))
    .resolves.toEqual({ error: 'conflict' });
  await expect(transition('verified', 'published', { requiresSecondReviewer: true, releaseApproved: true, dailyEligible: true }, publisher))
    .resolves.toEqual({ state: 'published' });
  expect((await policy())[cardId]).toMatchObject({ state: 'published', version: 2, dailyEligible: true });
  await expect(transition('published', 'deprecated')).resolves.toEqual({ state: 'deprecated' });
  await expect(review(reviewer, 'track', { id: cardId, version: 3, checksum: checksum('v3') })).resolves.toEqual({ state: 'draft' });
  expect((await policy())[cardId]).toMatchObject({ state: 'deprecated', version: 2 });
  const history = await review(reviewer, 'history', { id: cardId });
  expect(history).toHaveLength(8);
  expect(history).toContainEqual(expect.objectContaining({ action: 'question.superseded', details: expect.objectContaining({ version: 1, replacementVersion: 2 }) }));
});

it('attaches only frozen gameplay versions and lets administrators triage idempotently', async () => {
  const code = checksum(randomUUID());
  const session = checksum(randomUUID());
  const roomId = randomUUID();
  const dailyId = randomUUID();
  const classicId = randomUUID();
  const day = '2026-11-29';
  const prompt = { id: cardId, prompt: 'Verified question fixture' };
  await db.query("insert into public.mp_rooms(id,code,created_by,create_request,host,settings) values($1,'ABC234',$2,$3,$2,'{}')",
    [roomId, player, randomUUID()]);
  await db.query(`insert into public.mp_rounds(room_id,number,prompt,lookup,answers) values($1,1,$2,'{"_questionVersion":4}','[]')`,
    [roomId, JSON.stringify(prompt)]);
  await db.query('insert into public.daily_challenge_decks values($1,$2)', [day, JSON.stringify(Array(7).fill({ prompt, questionVersion: 5 }))]);
  await db.query(`insert into public.daily_challenge_attempts(id,day,kind,user_id,request_id,started_at,deadline)
    values($1,$2,'official',$3,$4,now(),now()+interval '25 seconds')`, [dailyId, day, player, randomUUID()]);
  await db.query('select public.classic_session_start($1,$2,$3,$4)',
    [classicId, checksum('browser'), player, JSON.stringify(Array(7).fill({ ...prompt, version: 6 }))]);

  await db.exec('set role service_role');
  try {
    await db.query("select public.beta_issue_invite($1,$2,$3,now()+interval '1 day',now()+interval '2 days',1)", [reviewer, code, origin]);
    await db.query('select public.beta_redeem($1,$2,$3)', [code, session, origin]);
    const file = (id: string, area: string, matchId: string, questionId: string | undefined = cardId, digest = session) => scalar<boolean>(
      "select public.beta_file_feedback_v2($1,$2,$3,'incorrect_question',$4,'The displayed answer needs checking.',$5::jsonb) as value",
      [digest, origin, id, area, JSON.stringify({ area, matchId, round: 1, questionId })],
    );
    const request = randomUUID();
    await expect(file(request, 'multiplayer', roomId, cardId, checksum('wrong'))).resolves.toBe(false);
    await expect(file(request, 'multiplayer', roomId)).resolves.toBe(true);
    await expect(file(request, 'multiplayer', roomId)).resolves.toBe(true);
    await expect(file(randomUUID(), 'daily', dailyId, undefined)).resolves.toBe(true);
    await expect(file(randomUUID(), 'classic', classicId)).resolves.toBe(true);

    const listing = (actor: string) => scalar<{ rows: { id: string; area: string; status: string; context: object }[] }>(
      "select public.beta_review_feedback($1,'list','{}') as value", [actor]);
    await expect(listing(player)).rejects.toMatchObject({ code: '42501' });
    const { rows } = await listing(reviewer);
    expect(rows).toHaveLength(3);
    for (const [area, questionVersion] of [['multiplayer', 4], ['daily', 5], ['classic', 6]] as const) {
      expect(rows.find(row => row.area === area)?.context).toMatchObject({ questionId: cardId, questionVersion, round: 1 });
    }
    expect(rows[0]).not.toHaveProperty('session_id');
    const update = (status: string) => scalar("select public.beta_review_feedback($1,'update',$2::jsonb) as value",
      [reviewer, JSON.stringify({ id: rows[0].id, expected: 'new', status, note: 'Owner reviewed.' })]);
    await expect(update('resolved')).resolves.toEqual({ status: 'resolved' });
    await expect(update('dismissed')).resolves.toEqual({ error: 'conflict' });
  } finally { await db.exec('reset role'); }
});

it('keeps direct authenticated roles out of review and feedback storage', async () => {
  await db.exec('set role authenticated');
  try {
    await expect(policy()).rejects.toMatchObject({ code: '42501' });
    await expect(review(reviewer, 'list', {})).rejects.toMatchObject({ code: '42501' });
    await expect(db.query('select * from public.beta_feedback')).rejects.toMatchObject({ code: '42501' });
    await expect(db.query('select * from public.question_revisions')).rejects.toMatchObject({ code: '42501' });
  } finally { await db.exec('reset role'); }
});
