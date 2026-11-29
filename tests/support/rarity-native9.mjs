// Runs against a disposable loopback PostgreSQL server only.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { setTimeout } from 'node:timers/promises';
import { applyMigrations, migrationFiles, openNativePostgres } from './native-postgres.mjs';

async function scalar(client, sql, params = []) {
  return (await client.query(sql, params)).rows[0]?.value;
}

async function waitForBlock(client, waitingPid, holdingPid) {
  for (let attempt = 0; attempt < 100; attempt++) {
    if (await scalar(client, 'select $1=any(pg_blocking_pids($2)) as value', [holdingPid, waitingPid])) return;
    await setTimeout(20);
  }
  assert.fail('The competing operation did not wait for the snapshot lock');
}

const postgres = await openNativePostgres();
try {
  await postgres.withDatabase(async (client, makePool) => {
    await applyMigrations(client, await migrationFiles());
    const pool = makePool('buzz_rarity_concurrency', 2);
    const launch = await pool.connect();
    const publisher = await pool.connect();
    try {
      const owner = randomUUID();
      const room = randomUUID();
      await client.query(`insert into public.mp_rooms(id,code,created_by,create_request,host,settings)
        values($1,'NATVRA',$2,$1,$2,'{}')`, [room, owner]);
      const launchPid = await scalar(launch, 'select pg_backend_pid() as value');
      const publisherPid = await scalar(publisher, 'select pg_backend_pid() as value');
      const installRounds = (connection, first, last) => connection.query(`
        insert into public.mp_rounds(room_id,number,prompt,lookup,answers)
        select $1,i,jsonb_build_object('id','synthetic-native-rarity'),'{"_questionVersion":2}',
          '[{"label":"Honey","weight":50,"key":"honey"},{"label":"Pollen","weight":20,"key":"pollen"}]'
        from generate_series($2::integer,$3::integer) i`, [room, first, last]);
      const persistedCards = () => scalar(client, `select jsonb_agg(jsonb_build_array(question_version,rarity_snapshot_id)
        order by number) as value from public.mp_rounds where room_id=$1`, [room]);

      // A publisher that already holds the lock finishes before the first card freezes.
      await publisher.query('begin');
      await publisher.query('set local role service_role');
      const first = Number(await scalar(publisher, 'select public.rarity_publish_snapshot() as value'));
      const firstLaunch = installRounds(launch, 1, 1);
      void firstLaunch.catch(() => {});
      await waitForBlock(client, launchPid, publisherPid);
      await publisher.query('commit');
      await firstLaunch;
      assert.deepEqual(await persistedCards(), [[2, first]]);

      // A launch that has begun freezes all of its rounds at one version.
      await launch.query('begin');
      await launch.query('set local role service_role');
      await installRounds(launch, 2, 2);
      const publishDuringLaunch = scalar(publisher, 'select public.rarity_publish_snapshot() as value');
      void publishDuringLaunch.catch(() => {});
      await waitForBlock(client, publisherPid, launchPid);
      await installRounds(launch, 3, 6);
      await launch.query('commit');
      const second = Number(await publishDuringLaunch);
      assert.ok(second > first);
      assert.deepEqual(await persistedCards(), Array.from({ length: 6 }, () => [2, first]));
      await installRounds(launch, 7, 7);
      assert.deepEqual((await persistedCards()).at(-1), [2, second]);

      console.log(JSON.stringify({ version: postgres.server.version, publisherFirst: first,
        launchFirst: first, subsequentSnapshot: second }, null, 2));
    } finally {
      await Promise.allSettled([launch.query('rollback'), publisher.query('rollback')]);
      launch.release();
      publisher.release();
      await pool.end();
    }
  });
} finally {
  await postgres.close();
}
