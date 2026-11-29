import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';

const mockPort = Number(process.env.BUZZ_FIXTURE_SUPABASE_PORT ?? 3128);
const appPort = Number(process.env.BUZZ_FIXTURE_NEXT_PORT ?? 3129);
const db = await PGlite.create();
await db.exec(`create role anon; create role authenticated; create role service_role bypassrls;
  create schema auth; create table auth.users(id uuid primary key);
  create function auth.uid() returns uuid language sql stable as 'select null::uuid';`);
for (const name of (await readdir('supabase/migrations')).sort()) {
  await db.exec(await readFile('supabase/migrations/' + name, 'utf8'));
}
await db.exec("update public.queue_rules set target_players=2,max_players=2 where mode in ('casual','casual-enhanced'); update public.queue_rules set min_players=2,target_players=2,max_players=2 where mode='ranked'");
const users = new Map<string, object>();
const rpc = {
  classic_session_start: ['p_id', 'p_browser_hash', 'p_user', 'p_questions'],
  classic_session_load: ['p_id', 'p_browser_hash'],
  classic_session_apply: ['p_id', 'p_browser_hash', 'p_revision', 'p_game', 'p_completed_at'],
  classic_session_save: ['p_id', 'p_browser_hash', 'p_user', 'p_summary'],
  classic_recent_question_ids: ['p_browser_hash', 'p_user'],
  ops_gate: ['p_keys', 'p_limits', 'p_seconds'],
  ops_health: [],
  daily_challenge_clock: [],
  daily_challenge_day_exists: ['p_day'],
  daily_challenge_install: ['p_day', 'p_deck'],
  daily_challenge_practice_exclusions: ['p_day'],
  daily_challenge_overview: ['p_user', 'p_guest', 'p_day'],
  daily_challenge_play: ['p_user', 'p_guest', 'p_day', 'p_action', 'p_attempt', 'p_round', 'p_answer', 'p_request', 'p_deck'],
  daily_recent_question_ids: ['p_day'],
  season_overview: ['p_user'],
  season_archive: ['p_user', 'p_page'],
  season_admin: ['p_user', 'p_action', 'p_data'],
  mission_overview: ['p_user'],
  mission_admin: ['p_user', 'p_action', 'p_data'],
  cos_enabled_state: [],
  cos_equipped_state: ['p_user'],
  cos_player_state: ['p_user'],
  cos_player_presentation: ['p_user'],
  cos_public_equipped: ['p_username'],
  cos_equip: ['p_user', 'p_slot', 'p_cosmetic'],
  cos_set_enabled: ['p_user', 'p_cosmetic', 'p_enabled'],
  p7_record_classic: ['p_user', 'p_id', 'p_score', 'p_correct', 'p_incorrect', 'p_difficulty', 'p_categories',
    'p_completed_at', 'p_duration_ms', 'p_xp', 'p_rare', 'p_streak'],
  enh_solo: ['p_actor','p_guest','p_code','p_request','p_loadout','p_deck'],
  enh_overview: ['p_user'],
  enh_save: ['p_user','p_loadout'],
  mp_gate: ['p_key', 'p_max', 'p_seconds'],
  mp_cleanup: [],
  mp_create: ['p_actor', 'p_guest', 'p_name', 'p_code', 'p_request', 'p_settings'],
  mp_action: ['p_actor', 'p_guest', 'p_action', 'p_room', 'p_data'],
  queue_action: ['p_actor', 'p_guest', 'p_action', 'p_data'],
  question_play_policy: [],
  question_selection_context: ['p_actor', 'p_offer', 'p_room'],
  queue_cleanup: [],
  leaderboard_read: ['p_metric','p_category','p_prefix','p_username','p_page'],
};
function jwt(id: string, guest: boolean) {
  const b = (d: object) => Buffer.from(JSON.stringify(d)).toString('base64url');
  return (
    b({ alg: 'HS256', typ: 'JWT' }) +
    '.' +
    b({ sub: id, session_id: randomUUID(), role: 'authenticated', is_anonymous: guest, exp: Math.floor(Date.now() / 1000) + 3600 }) +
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
    const url = new URL(req.url ?? '/', 'http://localhost');
    const path = url.pathname;
    async function readInput() {
      const chunks: Buffer[] = [];
      for await (const part of req) chunks.push(part);
      return JSON.parse(Buffer.concat(chunks).toString());
    }
    const guest = path === '/auth/v1/signup';
    const password = path === '/auth/v1/token' && url.searchParams.get('grant_type') === 'password';
    if (req.method === 'POST' && (guest || password)) {
      const input = guest ? null : await readInput();
      if (input && (!/^rank\d{1,8}@example\.test$/.test(input.email) || input.password !== 'test-fixture-passphrase'))
        return respond(401,{message:'Fixture identity unavailable'});
      const id = randomUUID();
      const user = {
        id,
        aud: 'authenticated',
        role: 'authenticated',
        is_anonymous: guest,
        ...(guest ? {} : {email:input.email,email_confirmed_at:new Date().toISOString()}),
        app_metadata: {},
        user_metadata: {},
        created_at: new Date().toISOString(),
      };
      await db.query('insert into auth.users values ($1)', [id]);
      if (!guest) await db.query('insert into public.profiles(user_id,username) values($1,$2)',[id,input.email.split('@')[0]]);
      if (input?.email === 'rank80808080@example.test') await db.query('insert into public.season_admins values ($1)', [id]);
      const token = jwt(id,guest);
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
    if (req.method === 'GET' && path === '/rest/v1/season_admins' && req.headers.authorization === 'Bearer ' + service) {
      const filter = url.searchParams.get('user_id');
      if (!filter?.startsWith('eq.')) return respond(400, { message: 'Fixture role lookup requires a user ID' });
      const membership = await db.query('select user_id from public.season_admins where user_id = $1', [filter.slice(3)]);
      return respond(200, membership.rows);
    }
    const entry = path.split('/').at(-1) ?? '';
    if (
      req.method === 'POST' &&
      path.startsWith('/rest/v1/rpc/') &&
      Object.hasOwn(rpc, entry) &&
      req.headers.authorization === 'Bearer ' + service
    ) {
      const data = await readInput();
      const params = rpc[entry as keyof typeof rpc].map((name) =>
        entry !== 'ops_gate' && typeof data[name] === 'object' && data[name] !== null ? JSON.stringify(data[name]) : data[name],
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
await new Promise<void>((resolve) => mock.listen(mockPort, '127.0.0.1', resolve));
const next = spawn(
  process.execPath,
  ['node_modules/next/dist/bin/next', 'start', '--hostname', '127.0.0.1', '--port', String(appPort)],
  {
    stdio: 'inherit',
    env: {
      ...process.env,
      BUZZILLION_APP_ORIGIN: 'http://127.0.0.1:' + appPort,
      SUPABASE_URL: 'http://127.0.0.1:' + mockPort,
      SUPABASE_PUBLISHABLE_KEY: 'fixture-only-publishable',
      SUPABASE_SERVICE_ROLE_KEY: service,
      DAILY_CHALLENGE_SEED: 'test-fixture-daily-selection-seed-2026',
    },
  },
);
for (const signal of ['SIGTERM', 'SIGINT'] as const) process.on(signal, () => next.kill(signal));
next.on('exit', () => {
  mock.close();
  void db.close().then(() => process.exit(next.exitCode ?? 0));
});
