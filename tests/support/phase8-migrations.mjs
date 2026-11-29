// Runs only against a disposable PostgreSQL server on loopback.
import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';
import { applyMigrations, migrationFiles, openNativePostgres } from './native-postgres.mjs';

const account = '00000000-0000-4000-8000-000000000001';
const other = '00000000-0000-4000-8000-000000000002';
const match = '00000000-0000-4000-8000-000000000003';
const room = '00000000-0000-4000-8000-000000000004';
const season = '00000000-0000-4000-8000-000000000005';

async function scalar(client, sql, params = []) {
  const { rows: [row] } = await client.query(sql, params);
  return row?.value;
}

async function schemaState(client) {
  const { rows } = await client.query(`
    select 'table' as kind,c.relname as name,concat_ws(' ',c.relrowsecurity::text,c.relacl::text) as definition from pg_class c
    join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and c.relkind='r'
    union all select 'column',table_name||'.'||column_name,data_type||' '||is_nullable||' '||coalesce(column_default,'')
      from information_schema.columns where table_schema='public'
    union all select 'index',indexname,indexdef from pg_indexes where schemaname='public'
    union all select 'policy',tablename||'.'||policyname,concat_ws(' ',permissive,roles::text,cmd,qual,with_check)
      from pg_policies where schemaname='public'
    union all select 'function',p.oid::regprocedure::text,concat_ws(' ',p.proacl::text,pg_get_functiondef(p.oid)) from pg_proc p
      join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.prokind='f'
    union all select 'constraint',c.conrelid::regclass::text||'.'||c.conname,pg_get_constraintdef(c.oid) from pg_constraint c
      join pg_namespace n on n.oid=c.connamespace where n.nspname='public'
    union all select 'trigger',t.tgrelid::regclass::text||'.'||t.tgname,pg_get_triggerdef(t.oid) from pg_trigger t
      join pg_class c on c.oid=t.tgrelid join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and not t.tgisinternal
    order by kind,name,definition`);
  return rows;
}

async function seedCheckpoint(client, applied) {
  if (applied===0) return;
  await client.query('insert into auth.users(id) values($1),($2)', [account, other]);
  await client.query("insert into public.profiles(user_id,username,visibility) values($1,'upgrade_account','private'),($2,'upgrade_outsider','public')", [account, other]);
  await client.query(`select public.record_classic($1,$2,430,6,1,'Mixed','{"Bees":{"correct":6,"total":7}}',
    '2026-11-01T12:00:00Z',70000,125)`, [account, match]);
  if (applied>=3) {
    await client.query(`insert into public.mp_rooms(id,code,created_by,create_request,host,settings) values($1,'UPGRD2',$2,$1,$2,
      '{"rounds":7,"seconds":25,"maxPlayers":6,"guests":false,"filters":{}}')`, [room, account]);
    await client.query("insert into public.mp_members(room_id,actor,name,guest) values($1,$2,'upgrade_account',false)", [room, account]);
  }
  if (applied>=4) await client.query('insert into public.rank_players values($1,1211,1250,5,7,3,14)', [account]);
  if (applied>=5) await client.query("select public.enh_save($1,'[\"haste\",\"focus\",\"mark\"]')", [account]);
  if (applied>=6) {
    await client.query(`insert into public.season_periods(id,name,status,starts_at,ends_at,activated_at,completed_at)
      values($1,'Archive upgrade fixture','completed','2026-09-01Z','2026-10-31Z','2026-09-01Z','2026-10-31Z')`, [season]);
    await client.query('insert into public.season_progress values($1,$2,700,7)', [season, account]);
    await client.query('insert into public.season_xp_archive values($1,$2,700,7,null)', [season, account]);
  }
  if (applied>=7) await client.query("select public.cos_grant($1,'neon-pollen-rank','migration-fixture')", [account]);
  if (applied>=8) await client.query("insert into public.seasonal_achievements(user_id,key) values($1,'upgrade-existing-award')", [account]);
  if (applied>=9) {
    await client.query("insert into public.daily_challenge_decks values('2026-11-01','[{},{},{},{},{},{},{}]')");
    await client.query(`insert into public.daily_challenge_attempts(user_id,day,kind,request_id,started_at,deadline,round,results,score,correct,completed_at)
      values($1,'2026-11-01','official',$2,'2026-11-01T12:00:00Z','2026-11-01T12:10:00Z',7,'[{},{},{},{},{},{},{}]',573,6,'2026-11-01T12:02:00Z')`, [account, match]);
  }
  if (applied>=10) await client.query("insert into public.p7_game_events values($1,'upgrade-event','classic','2026-11-01T12:00:00Z','{}')", [account]);
  if (applied>=11) await client.query("select public.classic_session_start($1,repeat('a',64),$2,'[{},{},{},{},{},{},{}]')", [match, account]);
  if (applied>=12) {
    await client.query('insert into public.season_admins(user_id) values($1)', [account]);
    await client.query(`select public.beta_issue_invite($1,repeat('b',64),'http://localhost:3000',
      clock_timestamp()+interval '1 day',clock_timestamp()+interval '2 days',1)`, [account]);
    await client.query("select public.beta_redeem(repeat('b',64),repeat('c',64),'http://localhost:3000')");
  }
  if (applied>=14) {
    await client.query(`insert into public.question_revisions
      (question_id,version,checksum,state,ranked_eligible,daily_eligible,verified_by)
      values('upgrade-question',2,repeat('d',64),'published',true,false,$1)`, [account]);
    await client.query(`select public.beta_file_feedback_v2(repeat('c',64),'http://localhost:3000',$1,
      'difficulty','classic','Upgrade fixture for question feedback.',null)`, [match]);
  }
}

async function verifyInstalled(client) {
  const publication = await scalar(client, `select jsonb_agg(jsonb_build_object('table',schemaname||'.'||tablename,'columns',attnames)
    order by schemaname,tablename) as value
    from pg_publication_tables where pubname='supabase_realtime'`);
  assert.deepEqual(publication, [{ table: 'public.mp_signals', columns: ['room_id','version'] }]);
  const publicTablesWithoutRls = await scalar(client, `select coalesce(array_agg(relname::text),'{}') as value from pg_class c
    join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and c.relkind='r' and not relrowsecurity`);
  assert.deepEqual(publicTablesWithoutRls, []);
  assert.equal(await scalar(client, `select count(*)::int as value from public.season_periods s join public.season_rewards r on r.season_id=s.id
    where s.name='The First Bloom' and s.status='upcoming' and s.starts_at is null and s.ends_at is null and s.reset_percent=0`), 50);
  assert.equal(await scalar(client, 'select count(*)::int as value from public.cos_catalog'), 75);
  for (const signature of ['public.queue_action(uuid,boolean,text,jsonb)', 'public.season_admin(uuid,text,jsonb)',
    'public.season_add_xp(uuid,timestamptz,text,integer)', 'public.daily_challenge_install(date,jsonb)',
    'public.p7_record_game(uuid,text,text,timestamptz,jsonb)', 'public.classic_session_save(uuid,text,uuid,jsonb)',
    'public.beta_issue_invite(uuid,text,text,timestamptz,timestamptz,integer)', 'public.beta_redeem(text,text,text,text)',
    'public.ops_gate(text[],integer[],integer[])', 'public.ops_health()', 'public.question_play_policy()',
    'public.question_review_admin(uuid,text,jsonb)', 'public.beta_review_feedback(uuid,text,jsonb)',
    'public.rarity_publish_snapshot()', 'public.account_extended_achievements(uuid)']) {
    const permissions = await scalar(client, `select jsonb_build_array(has_function_privilege('anon',$1,'execute'),
      has_function_privilege('authenticated',$1,'execute'),has_function_privilege('service_role',$1,'execute')) as value`, [signature]);
    assert.deepEqual(permissions, [false, false, true], signature);
  }
}

async function verifyPreserved(client, applied) {
  if (applied===0) return;
  assert.equal(await scalar(client, 'select score::int as value from public.player_matches where id=$1', [match]), 430);
  assert.deepEqual(await scalar(client, 'select jsonb_build_array(matches,best,xp) as value from public.player_totals where user_id=$1', [account]), [1, 430, 125]);
  assert.equal(await scalar(client, "select count(*)::int as value from public.player_achievements where user_id=$1 and key='first-flight'", [account]), 1);
  if (applied>=4) assert.deepEqual(await scalar(client, 'select jsonb_build_array(rating,peak,wins) as value from public.rank_players where user_id=$1', [account]), [1211, 1250, 3]);
  if (applied>=5) assert.deepEqual(await scalar(client, 'select loadout as value from public.enh_preferences where user_id=$1', [account]), ['haste', 'focus', 'mark']);
  if (applied>=6) assert.equal(await scalar(client, 'select xp::int as value from public.season_xp_archive where user_id=$1 and season_id=$2', [account, season]), 700);
  if (applied>=7) assert.equal(await scalar(client, "select source as value from public.cos_ownership where user_id=$1 and cosmetic_id='neon-pollen-rank'", [account]), 'migration-fixture');
  if (applied>=8) assert.equal(await scalar(client, "select count(*)::int as value from public.seasonal_achievements where user_id=$1 and key='upgrade-existing-award'", [account]), 1);
  if (applied>=9) assert.equal(await scalar(client, 'select score as value from public.daily_challenge_attempts where user_id=$1 and request_id=$2', [account, match]), 573);
  if (applied>=10) assert.equal(await scalar(client, 'select event_key as value from public.p7_game_events where user_id=$1', [account]), 'upgrade-event');
  if (applied>=11) assert.equal(await scalar(client, "select game->>'phase' as value from public.classic_sessions where id=$1 and user_id=$2", [match, account]), 'question');
  if (applied>=12) assert.equal(await scalar(client, "select public.beta_session_valid(repeat('c',64),'http://localhost:3000') as value"), true);
  if (applied>=14) {
    assert.deepEqual(await scalar(client, `select jsonb_build_array(version,state,ranked_eligible,daily_eligible) as value
      from public.question_revisions where question_id='upgrade-question'`), [2, 'published', true, false]);
    assert.equal(await scalar(client, 'select status as value from public.beta_feedback where request_id=$1', [match]), 'new');
  }

  if (applied>=3) {
    await client.query('begin');
    try {
      await client.query('set local role authenticated');
      await client.query("select set_config('request.jwt.claims',$1,true)", [JSON.stringify({ sub: other, role: 'authenticated' })]);
      assert.equal(await scalar(client, 'select count(*)::int as value from public.mp_signals'), 0);
      await client.query("select set_config('request.jwt.claims',$1,true)", [JSON.stringify({ sub: account, role: 'authenticated' })]);
      assert.equal(await scalar(client, 'select version as value from public.mp_signals where room_id=$1', [room]), 1);
      assert.equal(await scalar(client, 'select username as value from public.profiles where user_id=$1', [account]), 'upgrade_account');
    } finally {
      await client.query('rollback');
    }
  }

  await client.query('delete from auth.users where id=$1', [account]);
  for (const table of ['profiles','player_matches','player_totals','player_achievements','rank_players','enh_preferences',
    'season_progress','season_xp_archive','cos_ownership','seasonal_achievements','daily_challenge_attempts','p7_game_events',
    'classic_sessions','season_admins']) {
    assert.equal(await scalar(client, `select count(*)::int as value from public.${table} where user_id=$1`, [account]), 0, table);
  }
  if (applied>=12) assert.equal(await scalar(client, "select issued_by as value from public.beta_invites where digest=repeat('b',64)"), null);
  if (applied>=14) assert.equal(await scalar(client, "select verified_by as value from public.question_revisions where question_id='upgrade-question'"), null);
  assert.equal(await scalar(client, 'select count(*)::int as value from public.mp_members where actor=$1', [account]), 0);
  assert.equal(await scalar(client, 'select username as value from public.profiles where user_id=$1', [other]), 'upgrade_outsider');
}

const postgres = await openNativePostgres();
try {
  const migrations = await migrationFiles();
  assert.ok(migrations.length>=13);
  assert.equal(new Set(migrations.map(({ name }) => name.slice(0, 14))).size, migrations.length,
    'A Supabase migration timestamp must identify exactly one migration.');
  let installedSchema;
  let rollbackCheck = false;
  const cases = [];
  for (let applied=0; applied<migrations.length; applied++) {
    const started = performance.now();
    await postgres.withDatabase(async client => {
      await applyMigrations(client, migrations.slice(0, applied));
      await seedCheckpoint(client, applied);
      if (applied===migrations.length-1) {
        const original = await schemaState(client);
        const latest = migrations.at(-1);
        assert.match(latest.sql, /^\s*(?:--[^\n]*\n\s*)*begin\s*;/i);
        assert.match(latest.sql, /\bcommit\s*;\s*$/i);
        await assert.rejects(client.query(latest.sql.replace(/\bcommit\s*;\s*$/i, 'select 1/0; commit;')), { code: '22012' });
        await client.query('rollback');
        assert.deepEqual(await schemaState(client), original);
        rollbackCheck = true;
      }
      await applyMigrations(client, migrations.slice(applied));
      await verifyInstalled(client);
      const schema = await schemaState(client);
      if (applied===0) installedSchema = schema;
      else assert.deepEqual(schema, installedSchema);
      await verifyPreserved(client, applied);
    });
    cases.push({ from: migrations[applied-1]?.name ?? 'empty', through: migrations.at(-1).name,
      elapsedMs: Math.round(performance.now()-started) });
  }
  console.log(JSON.stringify({ ...postgres.server, cases, rollbackCheck }, null, 2));
} finally {
  await postgres.close();
}
