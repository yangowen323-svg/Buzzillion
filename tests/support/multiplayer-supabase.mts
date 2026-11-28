import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';

const db = await PGlite.create();
await db.exec(`create role anon; create role authenticated; create role service_role bypassrls;
  create schema auth; create table auth.users(id uuid primary key);
  create function auth.uid() returns uuid language sql stable as 'select null::uuid';`);
for (const name of (await readdir('supabase/migrations')).sort()) {
  await db.exec(await readFile('supabase/migrations/' + name, 'utf8'));
}
const users = new Map<string, object>();
const rpc = {
  mp_gate: ['p_key', 'p_max', 'p_seconds'],
  mp_cleanup: [],
  mp_create: ['p_actor', 'p_guest', 'p_name', 'p_code', 'p_request', 'p_settings'],
  mp_action: ['p_actor', 'p_guest', 'p_action', 'p_room', 'p_data'],
};
function jwt(id: string) {
  const b = (d: object) => Buffer.from(JSON.stringify(d)).toString('base64url');
  return (
    b({ alg: 'HS256', typ: 'JWT' }) +
    '.' +
    b({ sub: id, role: 'authenticated', is_anonymous: true, exp: Math.floor(Date.now() / 1000) + 3600 }) +
    '.c2ln'
  );
}
const service = 'fixture-only-service-role';
const mock = createServer(async (req, res) => {
  const respond = (status: number, data: unknown) => {
    res.writeHead(status, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(data));
  };
  try {
    const path = new URL(req.url ?? '/', 'http://localhost').pathname;
    if (req.method === 'POST' && path === '/auth/v1/signup') {
      const id = randomUUID();
      const user = {
        id,
        aud: 'authenticated',
        role: 'authenticated',
        is_anonymous: true,
        app_metadata: {},
        user_metadata: {},
        created_at: new Date().toISOString(),
      };
      await db.query('insert into auth.users values ($1)', [id]);
      const token = jwt(id);
      users.set(token, user);
      return respond(200, {
        user,
        access_token: token,
        refresh_token: randomUUID(),
        token_type: 'bearer',
        expires_in: 3600,
      });
    }
    if (path === '/auth/v1/user') {
      const user = users.get(req.headers.authorization?.replace('Bearer ', '') ?? '');
      return user ? respond(200, user) : respond(401, { message: 'No fixture session' });
    }
    const entry = path.split('/').at(-1) ?? '';
    if (
      req.method === 'POST' &&
      path.startsWith('/rest/v1/rpc/') &&
      Object.hasOwn(rpc, entry) &&
      req.headers.authorization === 'Bearer ' + service
    ) {
      const chunks: Buffer[] = [];
      for await (const part of req) chunks.push(part);
      const data = JSON.parse(Buffer.concat(chunks).toString());
      const params = rpc[entry as keyof typeof rpc].map((name) =>
        typeof data[name] === 'object' && data[name] !== null ? JSON.stringify(data[name]) : data[name],
      );
      const result = await db.query<{ result: unknown }>(
        `select public.${entry}(${params.map((_, i) => '$' + (i + 1)).join(',')}) as result`,
        params,
      );
      return respond(200, result.rows[0].result);
    }
    return respond(404, { message: 'Fixture endpoint unavailable' });
  } catch (error) {
    const failure = error as { message?: string; code?: string };
    console.error('Multiplayer fixture:', failure.message);
    return respond(400, { message: failure.message, code: failure.code });
  }
});
await new Promise<void>((resolve) => mock.listen(3128, '127.0.0.1', resolve));
const next = spawn(
  process.execPath,
  ['node_modules/next/dist/bin/next', 'start', '--hostname', '127.0.0.1', '--port', '3129'],
  {
    stdio: 'inherit',
    env: {
      ...process.env,
      BUZZILLION_APP_ORIGIN: 'http://127.0.0.1:3129',
      SUPABASE_URL: 'http://127.0.0.1:3128',
      SUPABASE_PUBLISHABLE_KEY: 'fixture-only-publishable',
      SUPABASE_SERVICE_ROLE_KEY: service,
    },
  },
);
for (const signal of ['SIGTERM', 'SIGINT'] as const) process.on(signal, () => next.kill(signal));
next.on('exit', () => {
  mock.close();
  void db.close().then(() => process.exit(next.exitCode ?? 0));
});
