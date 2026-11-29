// Run against a fresh loopback PostgreSQL cluster with pg available to Node.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import { performance } from 'node:perf_hooks';
import { createRequire } from 'node:module';
const loadDriver = createRequire(import.meta.url);
const { Pool } = loadDriver(process.env.BUZZILLION_PG_DRIVER ?? 'pg');

const pool = new Pool({ host: '127.0.0.1', max: 24, statement_timeout: 15_000 });
const facts = { score: 505, correct: 6, rounds: 7, rare: 3, streak: 5, categories: { Bees: 6 }, abilities: 0 };
const deck = Array.from({ length: 7 }, (_, index) => ({
  prompt: { id: 'native-' + index, prompt: 'Name a fixture answer.', category: 'Bees', difficulty: 'Beginner' },
  lookup: { honey: 0 },
  answers: [{ label: 'Honey', weight: 10 }],
}));

async function rpc(name, args) {
  const connection = await pool.connect();
  try {
    await connection.query('begin');
    await connection.query('set local role service_role');
    const placeholders = args.map((_, index) => '$' + (index + 1)).join(',');
    const result = await connection.query('select public.' + name + '(' + placeholders + ') as value', args);
    await connection.query('commit');
    return result.rows[0].value;
  } catch (error) {
    await connection.query('rollback');
    throw error;
  } finally {
    connection.release();
  }
}

async function benchmark(run) {
  for (let i = 0; i < 5; i++) await run();
  const values = [];
  for (let i = 0; i < 40; i++) {
    const started = performance.now();
    await run();
    values.push(performance.now() - started);
  }
  values.sort((a, b) => a - b);
  return { p50Ms: +values[19].toFixed(2), p95Ms: +values[37].toFixed(2) };
}

async function main() {
  const format = (result) => result.rows[0].value;
  const existing = format(await pool.query("select count(*)::int as value from pg_tables where schemaname='public'"));
  assert.equal(existing, 0, 'Use a fresh local test database.');
  await pool.query(`create role anon; create role authenticated; create role service_role bypassrls;
    create schema auth; create table auth.users(id uuid primary key);
    create function auth.uid() returns uuid language sql stable as 'select null::uuid';`);
  for (const file of (await readdir('supabase/migrations')).sort()) {
    await pool.query(await readFile('supabase/migrations/' + file, 'utf8'));
  }

  const user = randomUUID();
  const admin = randomUUID();
  await pool.query('insert into auth.users values($1),($2)', [user, admin]);
  await pool.query("insert into public.profiles(user_id,username,visibility) values($1,'daily_native','public'),($2,'native_admin','private')", [user, admin]);
  const season = format(await pool.query("select id as value from public.season_periods where name='The First Bloom'"));
  const command = JSON.stringify({ seasonId: season, startsAt: 'now' });
  assert.equal((await rpc('season_admin', [user, 'schedule', command])).error, 'forbidden');
  await pool.query('insert into public.season_admins(user_id) values($1)', [admin]);
  assert.equal((await rpc('season_admin', [admin, 'schedule', command])).season.status, 'active');

  const day = await rpc('daily_challenge_clock', []);
  const installs = await Promise.all(Array.from({ length: 12 }, () => rpc('daily_challenge_install', [day, JSON.stringify(deck)])));
  assert.ok(installs.every(Boolean));
  assert.equal(format(await pool.query('select count(*)::int as value from public.daily_challenge_decks')), 1);

  const play = (kind, id = null, round = null, answer = null) =>
    rpc('daily_challenge_play', [user, null, day, kind, id, round, answer, randomUUID(), null]);
  const starts = await Promise.all(Array.from({ length: 24 }, () => play('official')));
  assert.equal(new Set(starts.map(row => row.attempt.id)).size, 1);
  const attempt = starts[0].attempt.id;
  for (let round = 1; round < 7; round++) {
    await play('submit', attempt, round, 'honey');
    await play('next', attempt, round);
  }
  const results = await Promise.all(Array.from({ length: 16 }, () => play('submit', attempt, 7, 'honey')));
  assert.ok(results.every(result => result.attempt.score === 637));
  assert.equal(format(await pool.query("select count(*)::int as value from public.p7_game_events where mode='daily'")), 1);

  // Duplicate and independent verified match settlements compete on the same
  // user's mission rows and seasonal cap over independent connections.
  const events = Array.from({ length: 12 }, (_, index) => 'native:' + index);
  await Promise.all(events.flatMap(key => [key, key]).map(key => rpc('p7_record_game',
    [user, key, 'classic', new Date().toISOString(), JSON.stringify(facts)])));
  assert.equal(format(await pool.query('select count(*)::int as value from public.p7_game_events where user_id=$1', [user])), 13);
  assert.equal(format(await pool.query("select coalesce(sum(xp),0)::int as value from public.season_xp_events where user_id=$1 and event_key !~ '^mission:'", [user])), 180);
  assert.equal(format(await pool.query(`select count(*)::int as value from (
    select event_key from public.season_xp_events where user_id=$1 and event_key like 'mission:%'
      group by event_key having count(*)>1) duplicates`, [user])), 0);
  assert.equal(format(await pool.query(`select count(*)::int as value from public.season_xp_events
    where user_id=$1 and event_key like 'mission:%'`, [user])),
  format(await pool.query('select count(*)::int as value from public.mission_progress where user_id=$1 and completed_at is not null', [user])));

  await pool.query(`with sample as (select gen_random_uuid() id,i from generate_series(1,2000) i),
    accounts as (insert into auth.users select id from sample)
    insert into public.profiles(user_id,username,visibility)
    select id,'native_fixture_'||i,'public' from sample`);
  await pool.query(`insert into public.daily_challenge_attempts
    (user_id,kind,day,request_id,started_at,completed_at,deadline,round,results,score,correct)
    select user_id,'official',$1,gen_random_uuid(),now(),now(),now(),7,
      '[{},{},{},{},{},{},{}]'::jsonb,300+(row_number() over(order by user_id)%300),5
    from public.profiles where username like 'native_fixture_%'`, [day]);
  await pool.query(`insert into public.season_progress(season_id,user_id,xp,level)
    select $1,user_id,100*level,level from (
      select user_id,1+(row_number() over(order by user_id)%50)::int as level
      from public.profiles where username like 'native_fixture_%'
    ) ranked`, [season]);
  const dailyOverview = await benchmark(() => rpc('daily_challenge_overview', [user, null, day]));
  const seasonOverview = await benchmark(() => rpc('season_overview', [user]));
  const version = (await pool.query('show server_version')).rows[0].server_version;
  console.log(JSON.stringify({ version, concurrentStarts: 24, concurrentScoreReplays: 16,
    simultaneousEventRequests: 24, officialScores: 1, distinctGameplayEvents: 13,
    dailyGameplayXp: 180, leaderboardPlayers: 2001, dailyOverview, seasonOverview }, null, 2));
}

main().catch(error => { console.error(error); process.exitCode = 1; }).finally(() => pool.end());
