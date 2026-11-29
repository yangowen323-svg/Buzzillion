// Controlled, native PostgreSQL-only workload. An isolated database is created for each stage.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { availableParallelism } from 'node:os';
import { performance } from 'node:perf_hooks';
import { setTimeout } from 'node:timers/promises';
import { applyMigrations, migrationFiles, openNativePostgres } from './native-postgres.mjs';

const stages = [10, 25, 50, 100];
const boardProfiles = 2000;
const apiPoolLimit = 24;
const requestNames = ['queue_action', 'mp_action', 'leaderboard_read'];
const deck = Array.from({ length: 7 }, (_, index) => ({
  prompt: { id: `fixture-${index}`, prompt: 'Name a fixture answer.', category: 'Bees', difficulty: 'Beginner' },
  lookup: { honey: 0, pollen: 1 },
  answers: [{ label: 'Honey', weight: 32 }, { label: 'Pollen', weight: 14 }],
}));
const rounded = value => Number(value.toFixed(2));

function latency(samples) {
  if (samples.length===0) return null;
  const sorted = samples.toSorted((left, right) => left-right);
  const quantile = fraction => rounded(sorted[Math.ceil(sorted.length*fraction)-1]);
  return { p50Ms: quantile(0.50), p95Ms: quantile(0.95), p99Ms: quantile(0.99) };
}

async function runAsService(pool, name, args) {
  assert.ok(requestNames.includes(name));
  const connection = await pool.connect();
  try {
    await connection.query('begin; set local role service_role');
    const placeholders = args.map((_, index) => `$${index+1}`).join(',');
    const { rows: [{ value }] } = await connection.query(`select public.${name}(${placeholders}) as value`, args);
    await connection.query('commit');
    return value;
  } catch (error) {
    await connection.query('rollback');
    throw error;
  } finally {
    connection.release();
  }
}

async function hostSample(postmasterPid, backendPids) {
  if (!postmasterPid) return null;
  const processes = await Promise.all([postmasterPid, ...backendPids].map(async pid => {
    try {
      const [stat, status] = await Promise.all([readFile(`/proc/${pid}/stat`, 'utf8'), readFile(`/proc/${pid}/status`, 'utf8')]);
      const fields = stat.slice(stat.lastIndexOf(')')+2).split(' ');
      if (!status.includes('Name:\tpostgres') || (pid!==postmasterPid && Number(fields[1])!==postmasterPid)) return null;
      return { pid, ticks: Number(fields[11])+Number(fields[12]), anonKb: Number(/^RssAnon:\s*(\d+)/m.exec(status)?.[1] ?? 0) };
    } catch (error) {
      if (['ENOENT','EACCES'].includes(error.code)) return null;
      throw error;
    }
  }));
  const rows = processes.filter(Boolean);
  return rows.length ? { ticks: new Map(rows.map(row => [row.pid, row.ticks])), anonKb: rows.reduce((sum, row) => sum+row.anonKb, 0) } : null;
}

async function measure(client, makePool, size) {
  const poolSize = Math.min(size, apiPoolLimit);
  const application = `buzz_phase8_load_${size}`;
  const pool = makePool(application, poolSize);
  const monitor = makePool('buzz_phase8_metrics', 1);
  const samples = [];
  const readings = [];
  let monitoring = false;
  let monitorTask;
  const call = async (label, name, args, validate) => {
    const started = performance.now();
    try {
      const packet = await runAsService(pool, name, args);
      assert.ok(packet && !packet.error, `${label} response ${packet?.error ?? 'missing'}`);
      assert.ok(validate(packet), `${label} response ${packet?.notice ?? packet?.state ?? packet?.view?.phase ?? 'unexpected'}`);
      samples.push({ label, elapsed: performance.now()-started, success: true });
      return packet;
    } catch (error) {
      samples.push({ label, elapsed: performance.now()-started, success: false, error: String(error.message) });
      throw error;
    }
  };
  const queue = (actor, action, payload, validate) => call(`queue.${action}`, 'queue_action', [actor, false, action, JSON.stringify(payload)], validate);
  const roomAction = (player, action, payload, label, validate) => call(label, 'mp_action', [player.actor, false, action, player.room, JSON.stringify(payload)], validate);
  const expire = phase => client.query("update public.mp_rooms set deadline=clock_timestamp()-interval '1 second' where phase=$1", [phase]);
  const activity = async () => (await monitor.query(`with connections as (
    select *,datname=current_database() and application_name=$1 as workload from pg_stat_activity
  ) select count(*) filter (where workload)::int as connections,
    count(*) filter (where workload and state='active')::int as active,
    count(*) filter (where workload and wait_event='advisory')::int as advisory,
    count(*) filter (where workload and wait_event_type='Lock')::int as locks,
    array_agg(pid) as "backendPids" from connections`, [application])).rows[0];
  try {
    const actors = Array.from({ length: size }, () => randomUUID());
    await client.query(`with sample as (select gen_random_uuid() id,i from generate_series(1,$1::int) i),
      accounts as (insert into auth.users(id) select id from sample returning id),
      profiles as (insert into public.profiles(user_id,username,visibility)
        select sample.id,'load_fixture_'||i,case when i%7=0 then 'private' else 'public' end from sample
        join accounts on accounts.id=sample.id returning user_id,username)
      insert into public.rank_players(user_id,rating,peak,rated_matches,matches,wins)
        select user_id,800+(right(username,-13)::int%800),1600,10,10,2 from profiles`, [boardProfiles]);
    await client.query(`with accounts as (insert into auth.users(id) select unnest($1::uuid[]) returning id)
      insert into public.profiles(user_id,username,visibility)
      select id,'load_player_'||row_number() over(order by id),'public' from accounts`, [actors]);
    const admin = randomUUID();
    await client.query('insert into auth.users(id) values($1)', [admin]);
    await client.query('insert into public.season_admins(user_id) values($1)', [admin]);
    const { rows: [{ value: created }] } = await client.query("select public.season_admin($1,'create','{\"name\":\"Synthetic load fixture\"}') as value", [admin]);
    const seasonId = created.season.id;
    await client.query("select public.season_admin($1,'reward',jsonb_build_object('seasonId',$2::uuid,'level',1,'cosmetic','golden-hive-avatar'))", [admin, seasonId]);
    const { rows: [{ value: scheduled }] } = await client.query("select public.season_admin($1,'schedule',jsonb_build_object('seasonId',$2::uuid,'startsAt','now')) as value", [admin, seasonId]);
    assert.equal(scheduled.season.status, 'active');
    await client.query('analyze');

    const connections = await Promise.all(Array.from({ length: poolSize }, () => pool.connect()));
    connections.forEach(connection => connection.release());
    const { rows: [{ pid }] } = await monitor.query('select pg_backend_pid() pid');
    let postmasterPid;
    try {
      const stat = await readFile(`/proc/${pid}/stat`, 'utf8');
      postmasterPid = Number(stat.slice(stat.lastIndexOf(')')+2).split(' ')[1]);
    } catch (error) {
      if (!['ENOENT','EACCES'].includes(error.code)) throw error;
    }
    const hostStart = await hostSample(postmasterPid, (await activity()).backendPids);
    monitoring = true;
    monitorTask = (async () => {
      let resourceSampleAt = 0;
      while (monitoring) {
        const { backendPids, ...postgres } = await activity();
        const now = performance.now();
        const host = now>=resourceSampleAt ? await hostSample(postmasterPid, backendPids) : null;
        if (now>=resourceSampleAt) resourceSampleAt = now+200;
        readings.push({ ...postgres, anonKb: host?.anonKb ?? null });
        await setTimeout(20);
      }
    })();

    const started = performance.now();
    await Promise.all(actors.map(actor => queue(actor, 'join', { mode: 'ranked' }, row => ['searching','offered'].includes(row.state))));
    // Default Ranked enters its existing wider search a minute after joining. Age the waiting fixtures in SQL to avoid idle time.
    await client.query("update public.queue_entries set joined_at=clock_timestamp()-interval '61 seconds' where offer is null");
    const statuses = await Promise.all(actors.map(actor => queue(actor, 'status', {}, row => ['searching','offered'].includes(row.state))));
    const players = actors.flatMap((actor, index) => statuses[index].state==='offered' ? [{ actor, offer: statuses[index].offer }] : []);
    const expectedPlayers = size-size%6+(size%6>=4 ? size%6 : 0);
    assert.equal(players.length, expectedPlayers);
    const offers = [...new Set(players.map(player => player.offer))];
    assert.equal(offers.length, Math.ceil(expectedPlayers/6));

    await Promise.all(players.map(({ actor, offer }) => queue(actor, 'accept', { offer, bank: 'wiki', deck }, row => ['offered','active'].includes(row.state))));
    const active = await Promise.all(players.map(({ actor }) => queue(actor, 'status', {}, row => row.state==='active')));
    for (let index=0; index<players.length; index++) players[index].room = active[index].roomId;
    const rooms = [...new Set(players.map(player => player.room))];
    assert.equal(rooms.length, offers.length);
    const { rows: memberships } = await client.query(`select actor,room_id from public.mp_members where playing order by actor`);
    const observedRooms = new Map(memberships.map(member => [member.actor, member.room_id]));
    assert.equal(memberships.length, players.length);
    assert.equal(observedRooms.size, players.length);
    assert.ok(players.every(player => observedRooms.get(player.actor)===player.room));
    const { rows: [queueIntegrity] } = await client.query(`select count(*) filter (where q.offer is null)::int as waiting,
      count(*) filter (where o.room_id is null and q.offer is not null)::int as orphaned
      from public.queue_entries q left join public.queue_offers o on o.id=q.offer`);
    assert.deepEqual(queueIntegrity, { waiting: size-players.length, orphaned: 0 });

    let settlementMs;
    for (let round=1; round<=7; round++) {
      await expire('countdown');
      await Promise.all(players.map(player => roomAction(player, 'sync', {}, 'room.question', row => row.view.phase==='question' && row.view.round===round)));
      await Promise.all(players.map((player, index) => roomAction(player, 'submit', { round, answer: index%3 ? 'honey' : 'pollen' },
        'room.submit', row => row.notice==='accepted')));
      await expire('question');
      await Promise.all(players.map(player => roomAction(player, 'sync', {}, 'room.reveal', row => row.view.phase==='reveal')));
      await expire('reveal');
      const settling = performance.now();
      await Promise.all(players.map(player => roomAction(player, 'sync', {}, round===7 ? 'room.final' : 'room.countdown',
        row => row.view.phase===(round===7 ? 'results' : 'countdown'))));
      if (round===7) settlementMs = performance.now()-settling;
    }

    const { rows: [results] } = await client.query(`select (select count(*)::int from public.rank_matches where reason='rated') as matches,
      (select count(*)::int from public.rank_results where rated and not abandoned) as ratings,
      (select count(*)::int from public.p7_game_events where mode='ranked') as receipts,
      (select sum(version)::int from public.mp_signals) as "signalVersions",
      (select count(*)::int from public.mp_rooms r join public.mp_signals s on s.room_id=r.id and s.version=r.version) as "signaledRooms"`);
    assert.equal(results.matches, rooms.length);
    assert.equal(results.ratings, players.length);
    assert.equal(results.receipts, players.length);
    assert.equal(results.signaledRooms, rooms.length);
    await Promise.all(actors.map((_, index) => call('leaderboard.rating', 'leaderboard_read', ['rating', null, '', null, 1+index%5],
      row => row.rows.length===20 && row.more)));
    const elapsedMs = performance.now()-started;

    monitoring = false;
    await monitorTask;
    const hostEnd = await hostSample(postmasterPid, (await activity()).backendPids);
    let postgresCpuMs = null;
    if (hostStart && hostEnd) {
      let ticks = 0;
      for (const [pid, endTicks] of hostEnd.ticks) ticks += Math.max(0,endTicks-(hostStart.ticks.get(pid) ?? endTicks));
      postgresCpuMs = rounded(1000*ticks/Number(execFileSync('getconf', ['CLK_TCK'], { encoding: 'utf8' }).trim()));
    }
    const peak = key => Math.max(0, ...readings.map(row => row[key] ?? 0));
    const byOperation = {};
    for (const label of new Set(samples.map(sample => sample.label))) {
      const operation = samples.filter(sample => sample.label===label);
      byOperation[label] = { requests: operation.length, ...latency(operation.map(sample => sample.elapsed)) };
    }
    return { concurrentPlayers: size, poolSize, leaderboardSeedProfiles: boardProfiles,
      requests: samples.length, successes: samples.filter(sample => sample.success).length,
      errors: samples.filter(sample => !sample.success).length, elapsedMs: rounded(elapsedMs),
      ...latency(samples.map(sample => sample.elapsed)), byOperation, peakConnections: peak('connections'),
      peakActive: peak('active'), peakAdvisoryWait: peak('advisory'), peakLockWait: peak('locks'), monitorSamples: readings.length,
      postgresCpuMs, peakPostgresAnonymousRssMiB: hostStart ? rounded(Math.max(hostStart.anonKb, hostEnd?.anonKb ?? 0, peak('anonKb'))/1024) : null,
      seated: players.length, waiting: queueIntegrity.waiting, matches: results.matches, rankReceipts: results.ratings,
      resultReceipts: results.receipts, settlementMs: rounded(settlementMs), settlementsPerSecond: rounded(1000*results.matches/settlementMs),
      publishedSignalRowVersions: results.signalVersions };
  } catch (error) {
    const failures = samples.filter(sample => !sample.success);
    console.error(JSON.stringify({ concurrentPlayers: size, requestsBeforeFailure: samples.length, failures }));
    throw error;
  } finally {
    monitoring = false;
    await Promise.allSettled([monitorTask, pool.end()]);
    await monitor.end();
  }
}

const postgres = await openNativePostgres();
try {
  assert.ok(postgres.server.maxConnections>=apiPoolLimit+5, 'At least 29 PostgreSQL connections are needed for the local load test.');
  const migrations = await migrationFiles();
  console.log(JSON.stringify({ ...postgres.server, availableCpus: availableParallelism(), migration: migrations.at(-1)?.name }));
  for (const size of stages) {
    const result = await postgres.withDatabase(async (client, makePool) => {
      await applyMigrations(client, migrations);
      return measure(client, makePool, size);
    });
    console.log(JSON.stringify(result));
  }
} finally {
  await postgres.close();
}
