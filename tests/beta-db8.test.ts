import { createHash, randomUUID } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, expect, it } from 'vitest';

let db: PGlite;
const admin = randomUUID();
const player = randomUUID();
const origin = 'https://beta.example.test';
const staging = 'https://staging.example.test';
const digest = () => createHash('sha256').update(randomUUID()).digest('hex');

beforeAll(async () => {
  db = await PGlite.create();
  await db.exec(`create role anon; create role authenticated; create role service_role bypassrls;
    create schema auth; create table auth.users(id uuid primary key);
    create function auth.uid() returns uuid language sql stable as 'select null::uuid';`);
  for (const file of (await readdir('supabase/migrations')).filter(name => name <= '20261128001200_beta_access.sql').sort()) {
    await db.exec(await readFile('supabase/migrations/' + file, 'utf8'));
  }
  await db.query('insert into auth.users values($1),($2)', [admin, player]);
  await db.query('insert into public.season_admins values($1)', [admin]);
});
afterAll(async () => db?.close());

async function value<T>(query: string, parameters: unknown[] = []) {
  return (await db.query<{ value: T }>(query, parameters)).rows[0].value;
}
const issue = (code: string, maxUses = 1, actor = admin) => value<string>(
  `select public.beta_issue_invite($1,$2,$3,now()+interval '1 day',now()+interval '35 days',$4) as value`,
  [actor, code, origin, maxUses],
);
const redeem = (code: string, token: string, audience = origin, previous: string | null = null) => value<Date | null>(
  'select public.beta_redeem($1,$2,$3,$4) as value', [code, token, audience, previous],
);
const valid = (token: string, audience = origin) => value<boolean>(
  'select public.beta_session_valid($1,$2) as value', [token, audience],
);
const revoke = (actor: string, invite: string) => value<boolean>(
  'select public.beta_revoke_invite($1,$2) as value', [actor, invite],
);

it('atomically enforces invitation uses, permits one retry, and binds sessions to the issued origin', async () => {
  const code = digest();
  const tokens = Array.from({ length: 6 }, digest);
  const invite = await issue(code, 2);
  await expect(redeem(code, tokens[0], staging)).resolves.toBeNull();
  const results = await Promise.all(tokens.map(token => redeem(code, token)));
  expect(results.filter(Boolean)).toHaveLength(2);
  const used = results.findIndex(Boolean);
  const token = tokens[used];
  expect(results[used]?.getTime()).toBeLessThanOrEqual(Date.now() + 30 * 24 * 60 * 60 * 1_000);
  await expect(redeem(code, token)).resolves.toEqual(results[used]);
  await expect(value('select uses as value from public.beta_invites where id=$1', [invite])).resolves.toBe(2);
  await expect(valid(token)).resolves.toBe(true);
  await expect(valid(token, staging)).resolves.toBe(false);
});

it('protects invite management, retires replaced sessions, and rejects expired or revoked access', async () => {
  const initial = digest();
  const next = digest();
  const oldToken = digest();
  const newToken = digest();
  await expect(issue(initial, 1, player)).rejects.toThrow(/administrator required/i);
  const prior = await issue(initial);
  const replacement = await issue(next);
  await redeem(initial, oldToken);
  await redeem(next, newToken, origin, oldToken);
  await expect(valid(oldToken)).resolves.toBe(false);
  await expect(redeem(initial, oldToken)).resolves.toBeNull();
  await expect(valid(newToken)).resolves.toBe(true);
  await expect(revoke(player, replacement)).rejects.toThrow(/administrator required/i);
  await expect(revoke(admin, replacement)).resolves.toBe(true);
  await expect(revoke(admin, replacement)).resolves.toBe(false);
  await expect(valid(newToken)).resolves.toBe(false);
  await expect(redeem(next, newToken)).resolves.toBeNull();
  expect(await db.query('select action from public.season_audit where details->>\'inviteId\'=$1 order by id', [replacement]))
    .toMatchObject({ rows: [{ action: 'beta.invite.issue' }, { action: 'beta.invite.revoke' }] });

  const expiredCode = digest();
  const expiredInvite = await issue(expiredCode);
  await db.query(`update public.beta_invites set issued_at=now()-interval '2 days',
    redeem_before=now()-interval '1 day' where id=$1`, [expiredInvite]);
  await expect(redeem(expiredCode, digest())).resolves.toBeNull();
  await db.query(`update public.beta_sessions set created_at=now()-interval '2 days',
    expires_at=now()-interval '1 day',replaced_at=null where invite_id=$1`, [prior]);
  await expect(valid(oldToken)).resolves.toBe(false);
});

it('stores feedback once for the valid independent beta session and keeps direct client access closed', async () => {
  const code = digest();
  const token = digest();
  const requestId = randomUUID();
  const file = (audience: string) => value<boolean>(
    "select public.beta_file_feedback($1,$2,$3,'feedback','classic','Short feedback from a tester.') as value",
    [token, audience, requestId],
  );
  await db.exec('set role service_role');
  try {
    const invite = await issue(code);
    await redeem(code, token);
    await expect(file(staging)).resolves.toBe(false);
    await expect(file(origin)).resolves.toBe(true);
    await expect(file(origin)).resolves.toBe(true);
    expect((await db.query('select kind,area,message from public.beta_feedback where request_id=$1', [requestId])).rows)
      .toEqual([{ kind: 'feedback', area: 'classic', message: 'Short feedback from a tester.' }]);
    await revoke(admin, invite);
    await expect(file(origin)).resolves.toBe(false);
  } finally {
    await db.exec('reset role');
  }
  for (const role of ['anon', 'authenticated']) {
    await db.exec('set role ' + role);
    try {
      await expect(db.query('select * from public.beta_invites')).rejects.toThrow(/permission denied/);
      await expect(db.query('select * from public.beta_sessions')).rejects.toThrow(/permission denied/);
      await expect(db.query('select * from public.beta_feedback')).rejects.toThrow(/permission denied/);
      await expect(valid(token)).rejects.toThrow(/permission denied/);
      await expect(redeem(code, token)).rejects.toThrow(/permission denied/);
      await expect(file(origin)).rejects.toThrow(/permission denied/);
      await expect(issue(code)).rejects.toThrow(/permission denied/);
    } finally {
      await db.exec('reset role');
    }
  }
});
