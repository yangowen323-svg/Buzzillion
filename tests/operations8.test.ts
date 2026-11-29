import { createHmac } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';

const fixture = vi.hoisted(() => ({ rpc: vi.fn(), available: true }));
vi.mock('server-only', () => ({}));
vi.mock('../lib/server/supabase', () => ({
  config: () => fixture.available ? { secretKey: 'development-only-test-key' } : null,
  database: () => ({ rpc: fixture.rpc }),
}));

import { GET as health } from '../app/api/health/route';
import { requestIp } from '../lib/server/http';
import { minute, operationLog, rateGate } from '../lib/server/operations';
import { database } from '../lib/server/supabase';

let db: PGlite;
const owner = '539009e5-4449-4e34-a169-d180cad055f7';
const published = '23084217-36c1-458c-a7b5-575d1747f404';

beforeAll(async () => {
  db = await PGlite.create();
  await db.exec(`create role anon; create role authenticated; create role service_role bypassrls;
    create schema auth; create table auth.users(id uuid primary key);
    create function auth.uid() returns uuid language sql stable as
      'select nullif(current_setting(''request.jwt.claim.sub'',true),'''')::uuid';
    grant usage on schema auth to authenticated; grant execute on function auth.uid() to authenticated;`);
  for (const name of (await readdir('supabase/migrations')).sort()) {
    await db.exec(await readFile('supabase/migrations/' + name, 'utf8'));
  }
}, 30_000);
afterAll(async () => db?.close());
beforeEach(() => {
  fixture.available = true;
  vi.resetAllMocks();
});
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs(); });

async function as(role: 'anon' | 'authenticated' | 'service_role', run: () => Promise<void>) {
  await db.exec('set role ' + role);
  try { await run(); } finally { await db.exec('reset role'); }
}

it('applies shared database limits across requests and leaves no new keys when a shared ceiling is exhausted', async () => {
  const global = '0' + 'a'.repeat(64);
  const actor = '1' + 'b'.repeat(64);
  const other = '1' + 'c'.repeat(64);
  const gate = async (keys: string[], limits: number[]) => (
    await db.query<{ allowed: boolean }>('select public.ops_gate($1::text[],$2::int[],$3::int[]) as allowed',
      [keys,limits,keys.map(() => 60)])
  ).rows[0].allowed;

  await as('service_role', async () => {
    const attempts = await Promise.all([
      gate([actor,global],[1,3]),gate([global,actor],[3,1]),gate([global,other],[3,1]),
    ]);
    expect(attempts).toEqual([true,false,true]);
    const unallocated = '1' + 'd'.repeat(64);
    expect(await gate([unallocated,global],[1,3])).toBe(false);
    expect((await db.query('select key from public.mp_rates where key=$1',[unallocated])).rows).toEqual([]);
    await expect(gate([global,global],[3,3])).rejects.toMatchObject({ code:'22023' });
    await expect(gate([actor],[1_000_000])).rejects.toMatchObject({ code:'22023' });
    await expect(gate(['plaintext-email@example.test'],[2])).rejects.toMatchObject({ code:'22023' });
    await db.query("update public.mp_rates set ends_at=now()-interval '1 second' where key=any($1::text[])",[[global,actor]]);
    expect(await gate([global,actor],[3,1])).toBe(true);
    expect((await db.query('select public.ops_health() as ready')).rows).toEqual([{ready:true}]);
  });
});

it('reserves operations for the server and keeps direct profile access owner-only', async () => {
  await db.query('insert into auth.users values($1),($2)',[owner,published]);
  await db.query("insert into public.profiles (user_id,username,visibility) values($1,'ops_private','private'),($2,'ops_public','public')",
    [owner,published]);
  await as('anon', async () => {
    await expect(db.query('select username,avatar,visibility,created_at from public.profiles')).rejects.toMatchObject({ code:'42501' });
    await expect(db.query("select public.ops_gate(array['0'||repeat('1',64)],array[1],array[60])")).rejects.toMatchObject({ code:'42501' });
    await expect(db.query('select public.ops_health()')).rejects.toMatchObject({ code:'42501' });
  });
  await db.query("select set_config('request.jwt.claim.sub',$1,false)",[owner]);
  await as('authenticated', async () => {
    expect((await db.query('select username from public.profiles')).rows).toEqual([{username:'ops_private'}]);
    await expect(db.query('select public.ops_health()')).rejects.toMatchObject({ code:'42501' });
  });
  await as('service_role', async () => {
    expect((await db.query("select username from public.profiles where visibility='public'")).rows).toEqual([{username:'ops_public'}]);
  });
});

it('sends only scoped HMAC identifiers to the limit RPC and fails closed on errors', async () => {
  fixture.rpc.mockResolvedValueOnce({data:true,error:null}).mockResolvedValueOnce({data:false,error:null})
    .mockResolvedValueOnce({data:null,error:{message:'private provider details'}});
  const secret = 'fixture-secret';
  const address = 'someone@example.test';
  const buckets = [minute('all',120), { key:'email:' + address,max:5,seconds:900 }];
  expect(await rateGate(database(true),secret,'auth',buckets)).toBe(true);
  const digest = (key: string) => createHmac('sha256',secret).update(JSON.stringify(['auth',key])).digest('hex');
  expect(fixture.rpc).toHaveBeenCalledExactlyOnceWith('ops_gate',{
    p_keys:['0' + digest('all'),'1' + digest('email:'+address)],p_limits:[120,5],p_seconds:[60,900],
  });
  expect(await rateGate(database(true),secret,'auth',buckets)).toBe(false);
  await expect(rateGate(database(true),secret,'auth',buckets)).rejects.toThrow('Rate storage is unavailable');
});

it('uses only a trusted proxy IP header and canonicalizes IPv6 values', () => {
  vi.stubEnv('VERCEL','');
  vi.stubEnv('BUZZILLION_TRUSTED_IP_HEADER','');
  const forged = new Request('https://buzz.example.test',{headers:{'x-forwarded-for':'192.0.2.10'}});
  expect(requestIp(forged)).toBeNull();
  vi.stubEnv('VERCEL','1');
  expect(requestIp(forged)).toBe('192.0.2.10');
  const forwarded = new Request('https://buzz.example.test',{headers:{'x-forwarded-for':'192.0.2.10, 192.0.2.11'}});
  expect(requestIp(forwarded)).toBeNull();
  vi.stubEnv('BUZZILLION_TRUSTED_IP_HEADER','x-proxy-ip');
  const ipv6 = new Request('https://buzz.example.test',{headers:{'x-proxy-ip':'2001:0db8:0:0:0::1'}});
  expect(requestIp(ipv6)).toBe('2001:db8::1');
});

it('reports database readiness without exposing provider data or caching the result', async () => {
  const errors = vi.spyOn(console,'error').mockImplementation(() => {});
  fixture.rpc.mockResolvedValueOnce({data:true,error:null})
    .mockResolvedValueOnce({data:null,error:{message:'provider credential',hint:'private internal hostname'}});
  const ready = await health();
  expect(ready.status).toBe(200);
  expect(ready.headers.get('cache-control')).toBe('private, no-store');
  expect(await ready.json()).toEqual({status:'ok',database:'ok'});
  const unavailable = await health();
  expect(unavailable.status).toBe(503);
  expect(await unavailable.json()).toEqual({status:'unavailable',database:'unavailable'});
  const record = JSON.parse(errors.mock.calls[0][0] as string);
  expect(record).toEqual({ service:'buzzillion',at:expect.any(String),event:'database_unavailable',reason:'probe' });
  fixture.available = false;
  expect((await health()).status).toBe(503);
  expect(fixture.rpc).toHaveBeenCalledTimes(2);
});

it('logs only allowlisted event fields', () => {
  const warn = vi.spyOn(console,'warn').mockImplementation(() => {});
  const event = { event:'auth_rejected',action:'login',providerMessage:'private provider details' } as const;
  operationLog(event);
  expect(JSON.parse(warn.mock.calls[0][0] as string)).toEqual({
    service:'buzzillion',at:expect.any(String),event:'auth_rejected',action:'login',
  });
});
