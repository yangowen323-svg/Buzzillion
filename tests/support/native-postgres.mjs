import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';

const migrationsRoot = new URL('../../supabase/migrations/', import.meta.url);
const migrationName = /^\d{14}_[a-z0-9_]+\.sql$/;

export async function migrationFiles() {
  const files = (await readdir(migrationsRoot)).filter(file => migrationName.test(file)).sort();
  return Promise.all(files.map(async name => ({ name, sql: await readFile(new URL(name, migrationsRoot), 'utf8') })));
}

export async function openNativePostgres() {
  assert.equal(process.env.BUZZILLION_LOCAL_PG, '1', 'Enable the explicit local PostgreSQL test flag on a disposable server.');
  const loadDriver = createRequire(import.meta.url);
  const { Client, Pool } = loadDriver(process.env.BUZZILLION_PG_DRIVER ?? 'pg');
  const options = { host: '127.0.0.1', port: +(process.env.PGPORT ?? 5432), user: process.env.PGUSER ?? 'postgres',
    password: process.env.PGPASSWORD ?? '', connectionTimeoutMillis: 5_000, statement_timeout: 30_000, ssl: false };
  const control = new Client({ ...options, database: 'postgres', application_name: 'buzzillion_native_control' });
  await control.connect();
  try {
    const { rows: [server] } = await control.query(`select version() as version,current_setting('wal_level') as "walLevel",
      current_setting('max_connections')::int as "maxConnections", current_setting('shared_buffers') as "sharedBuffers"`);
    await control.query(`do $$ begin
      if not exists(select from pg_roles where rolname='anon') then create role anon nologin; end if;
      if not exists(select from pg_roles where rolname='authenticated') then create role authenticated nologin; end if;
      if not exists(select from pg_roles where rolname='service_role') then create role service_role nologin bypassrls; end if;
    end $$;`);
    return {
      server,
      async withDatabase(callback) {
        const database = `buzz_phase8_${randomBytes(8).toString('hex')}`;
        const dbOptions = { ...options, database };
        await control.query(`create database ${database} template template0`);
        const client = new Client({ ...dbOptions, application_name: 'buzzillion_native_fixture' });
        try {
          await client.connect();
          await client.query(`create schema auth;
            create table auth.users(id uuid primary key,is_anonymous boolean not null default false);
            create function auth.uid() returns uuid language sql stable set search_path='' as $$
              select coalesce(nullif(current_setting('request.jwt.claim.sub',true),''),
                nullif(current_setting('request.jwt.claims',true),'')::jsonb->>'sub')::uuid
            $$;
            create function auth.role() returns text language sql stable set search_path='' as $$
              select coalesce(nullif(current_setting('request.jwt.claim.role',true),''),
                nullif(current_setting('request.jwt.claims',true),'')::jsonb->>'role')
            $$;
            create function auth.jwt() returns jsonb language sql stable set search_path='' as $$
              select coalesce(nullif(current_setting('request.jwt.claims',true),'')::jsonb,'{}'::jsonb)
            $$;
            grant usage on schema auth to anon,authenticated,service_role;
            grant select on table auth.users to service_role;
            create publication supabase_realtime;`);
          return await callback(client, (name, max) => new Pool({ ...dbOptions, application_name: name, max }));
        } finally {
          await client.end();
          await control.query(`drop database ${database}`);
        }
      },
      close: () => control.end(),
    };
  } catch (error) {
    await control.end();
    throw error;
  }
}

export async function applyMigrations(client, migrations) {
  for (const { name, sql } of migrations) {
    try {
      await client.query(sql);
    } catch (error) {
      throw new Error(`${name} failed (${error.code ?? 'unknown SQLSTATE'}): ${error.message}`, { cause: error });
    }
  }
}
