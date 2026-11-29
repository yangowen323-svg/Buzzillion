import { spawn } from 'node:child_process';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { readFile, readdir } from 'node:fs/promises';
import { createServer, type IncomingMessage } from 'node:http';
import { PGlite } from '@electric-sql/pglite';
import { chromium, expect, type Browser } from '@playwright/test';

const port = Number(process.env.BUZZ_BETA_SMOKE_PORT || '3141');
const origin = 'http://127.0.0.1:' + port;
const serviceKey = 'local-beta-fixture-service';
const db = await PGlite.create();
const code = randomBytes(32).toString('base64url');
const admin = randomUUID();

const rpc = {
  beta_session_valid: ['p_session', 'p_origin'],
  beta_redeem: ['p_code', 'p_session', 'p_origin', 'p_previous'],
  beta_file_feedback: ['p_session', 'p_origin', 'p_request', 'p_kind', 'p_area', 'p_message'],
  beta_file_feedback_v2: ['p_session', 'p_origin', 'p_request', 'p_kind', 'p_area', 'p_message', 'p_context'],
  ops_gate: ['p_keys', 'p_limits', 'p_seconds'],
};

async function body(request: IncomingMessage) {
  const chunks: Buffer[] = [];
  for await (const chunk of request) chunks.push(chunk);
  return JSON.parse(Buffer.concat(chunks).toString()) as Record<string, unknown>;
}

const fixture = createServer(async (request, response) => {
  function send(status: number, data: unknown) {
    response.writeHead(status, { 'Content-Type': 'application/json' });
    response.end(JSON.stringify(data));
  }
  const name = new URL(request.url ?? '/', 'http://127.0.0.1').pathname.split('/').at(-1) ?? '';
  if (!Object.hasOwn(rpc, name) || request.headers.authorization !== 'Bearer ' + serviceKey) return send(404, {});
  try {
    const args = await body(request);
    const values = rpc[name as keyof typeof rpc].map(key => args[key]);
    const result = await db.query<{ result: unknown }>(
      `select public.${name}(${values.map((_, index) => '$' + (index + 1)).join(',')}) as result`, values,
    );
    send(200, result.rows[0].result);
  } catch {
    send(500, { message: 'The local fixture request failed.' });
  }
});

let browser: Browser | undefined;
let next: ReturnType<typeof spawn> | undefined;
try {
  await db.exec(`create role anon; create role authenticated; create role service_role bypassrls;
    create schema auth; create table auth.users(id uuid primary key);
    create function auth.uid() returns uuid language sql stable as 'select null::uuid';`);
  for (const migration of (await readdir('supabase/migrations')).sort()) {
    await db.exec(await readFile('supabase/migrations/' + migration, 'utf8'));
  }
  await db.query('insert into auth.users values($1)', [admin]);
  await db.query('insert into public.season_admins values($1)', [admin]);
  const invite = (await db.query<{ id: string }>(
    "select public.beta_issue_invite($1,$2,$3,now()+interval '1 day',now()+interval '2 days',1) as id",
    [admin, createHash('sha256').update(code).digest('hex'), origin],
  )).rows[0].id;

  fixture.listen(0, '127.0.0.1');
  await once(fixture, 'listening');
  const address = fixture.address();
  if (!address || typeof address === 'string') throw new Error('Could not start the beta database fixture.');
  next = spawn(process.execPath, ['node_modules/next/dist/bin/next', 'start', '--hostname', '127.0.0.1', '--port', String(port)], {
    stdio: ['ignore', 'ignore', 'inherit'],
    env: {
      ...process.env,
      VERCEL: '',
      BUZZILLION_APP_ORIGIN: origin,
      BUZZILLION_BETA_ACCESS: 'required',
      BUZZILLION_REGISTRATION_OPEN: 'false',
      BUZZILLION_MAINTENANCE_MODE: 'false',
      BUZZILLION_DISABLED_FEATURES: '',
      SUPABASE_URL: 'http://127.0.0.1:' + address.port,
      SUPABASE_PUBLISHABLE_KEY: 'local-beta-fixture-publishable',
      SUPABASE_SERVICE_ROLE_KEY: serviceKey,
    },
  });

  await expect.poll(async () => {
    if (next?.exitCode !== null) throw new Error('Next.js exited. Build the production app before running this smoke check.');
    return fetch(origin + '/beta').then(res => res.status, () => 0);
  }, { timeout: 12_000 }).toBe(200);

  browser = await chromium.launch({ executablePath: process.env.BUZZILLION_CHROMIUM_PATH });
  const tester = await browser.newContext();
  const page = await tester.newPage();
  const unauthenticated = await page.request.post(origin + '/api/classic', { data: { type: 'start' } });
  expect(unauthenticated.status()).toBe(403);
  await page.goto(origin + '/');
  await expect(page.getByRole('heading', { name: 'Enter the private beta' })).toBeVisible();
  await page.getByRole('link', { name: 'Privacy', exact: true }).click();
  await expect(page).toHaveURL(origin + '/privacy');

  await page.goto(origin + '/beta');
  await page.getByLabel('Invitation code').fill(code);
  await page.getByRole('button', { name: 'Enter private beta' }).click();
  await expect(page).toHaveURL(origin + '/');
  await page.reload();
  await expect(page.getByRole('button', { name: 'Play Classic', exact: true })).toBeVisible();
  const betaCookie = (await tester.cookies(origin)).find(cookie => cookie.name === 'buzz-beta-local');
  expect(betaCookie).toMatchObject({ domain: '127.0.0.1', httpOnly: true, sameSite: 'Lax', path: '/' });

  await page.getByRole('link', { name: 'Beta feedback', exact: true }).click();
  await page.getByLabel('Message').fill('Local beta smoke feedback from a tester.');
  await page.getByRole('button', { name: 'Send message', exact: true }).click();
  await expect(page.getByRole('status')).toHaveText('Thanks, your message was sent to the beta team.');
  const feedback = await db.query('select message from public.beta_feedback');
  expect(feedback.rows).toEqual([{ message: 'Local beta smoke feedback from a tester.' }]);
  const questionReport = await page.request.post(origin + '/api/beta/feedback', {
    headers: { origin },
    data: { requestId: randomUUID(), kind: 'difficulty', area: 'classic', message: 'Local question difficulty report.' },
  });
  expect(questionReport.ok()).toBe(true);
  const moderation = await db.query("select status,context from public.beta_feedback where kind='difficulty'");
  expect(moderation.rows).toEqual([{ status: 'new', context: {} }]);

  const outsider = await browser.newPage();
  await outsider.goto(origin + '/beta');
  await outsider.getByLabel('Invitation code').fill(code);
  await outsider.getByRole('button', { name: 'Enter private beta' }).click();
  await expect(outsider.getByRole('main').getByRole('alert')).toContainText('could not be redeemed');

  await db.query('select public.beta_revoke_invite($1,$2)', [admin, invite]);
  await page.goto(origin + '/');
  await expect(page.getByRole('heading', { name: 'Enter the private beta' })).toBeVisible();
  console.info('Local production beta browser smoke passed.');
} finally {
  await browser?.close();
  if (next?.pid && next.exitCode === null) {
    const exit = once(next, 'exit');
    next.kill();
    await exit;
  }
  if (fixture.listening) await new Promise<void>(resolve => fixture.close(() => resolve()));
  await db.close();
}
