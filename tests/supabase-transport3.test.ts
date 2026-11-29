import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const jar = vi.hoisted(() => new Map<string, { value: string; opts: Record<string, unknown> }>());
vi.mock('server-only', () => ({}));
vi.mock('next/headers', () => ({ cookies: async () => ({
  get: (name: string) => jar.get(name),
  getAll: () => [...jar].filter(([, item]) => item.opts.maxAge !== 0).map(([name, item]) => ({ name, value: item.value })),
  set: (name: string, value: string, opts: Record<string, unknown>) => jar.set(name, { value, opts }),
}) }));

import { authClient, clearSession, currentUser, isFresh, markFresh } from '../lib/server/supabase';

beforeEach(() => {
  jar.clear();
  vi.stubEnv('SUPABASE_URL', 'http://127.0.0.1:4561');
  vi.stubEnv('SUPABASE_PUBLISHABLE_KEY', 'mock-publishable');
  vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', 'mock-secret');
  vi.stubEnv('BUZZILLION_APP_ORIGIN', 'https://buzz.example.test');
});
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

it('uses the real SSR client cookie adapter with mocked Auth HTTP responses', async () => {
  const user = { id:'bcef9e73-70ee-4617-96ca-f975f3c24431', aud:'authenticated',
    email:'player@example.test', email_confirmed_at:'2026-11-28T00:00:00Z', created_at:'2026-11-28T00:00:00Z' };
  const body = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');
  const accessToken = (session: string, issued: number) => [body({ alg:'HS256',typ:'JWT' }),body({
    sub:user.id, session_id:session, iat:issued, exp:Math.floor(Date.now()/1000)+3600,
  }),'c2ln'].join('.');
  const sessionId = 'da9cb69b-b3ac-4b47-a416-b5961589ec14';
  let token = accessToken(sessionId,1);
  const fetchMock = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    expect(new Headers(init?.headers).get('apikey')).toBe('mock-publishable');
    if (url.pathname.endsWith('/token')) return Response.json({ user, access_token:token, refresh_token:'mock-refresh', token_type:'bearer', expires_in:3600 });
    if (url.pathname.endsWith('/user')) {
      expect(new Headers(init?.headers).get('authorization')).toBe('Bearer ' + token);
      return Response.json(user);
    }
    return new Response(null,{status:404});
  });
  vi.stubGlobal('fetch',fetchMock);
  const request = new Request('https://buzz.example.test/api/account/auth');
  expect(await currentUser(request)).toBeNull();
  const signed = await (await authClient(request)).auth.signInWithPassword({email:user.email,password:'1234567890'});
  expect(signed.error).toBeNull();
  expect([...jar].some(([key,val]) => key.startsWith('buzz-auth') && val.opts.httpOnly && val.opts.secure && val.opts.sameSite === 'lax')).toBe(true);
  expect((await currentUser(request))?.id).toBe(user.id);
  await markFresh(request,user.id,token);
  expect(await isFresh(request,user.id)).toBe(true);
  expect(await isFresh(request,'different-owner')).toBe(false);
  token = accessToken(sessionId,2);
  await (await authClient(request)).auth.signInWithPassword({email:user.email,password:'1234567890'});
  expect(await isFresh(request,user.id)).toBe(true);
  token = accessToken('498192b0-7bb3-4095-9d2a-9c9bd104ece3',3);
  await (await authClient(request)).auth.signInWithPassword({email:user.email,password:'1234567890'});
  expect(await isFresh(request,user.id)).toBe(false);
  await clearSession(request);
  expect(await currentUser(request)).toBeNull();
  expect(await isFresh(request,user.id)).toBe(false);
});
