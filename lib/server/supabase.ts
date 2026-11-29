import 'server-only';
import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { createServerClient } from '@supabase/ssr';
import { createClient } from '@supabase/supabase-js';
import { cookies } from 'next/headers';
import { supabaseEnvironment } from '../security/environment';
import { appOrigin } from './http';

const authCookie = 'buzz-auth';
const freshCookie = 'buzz-fresh';
const freshSeconds = 600;

export function config() { return supabaseEnvironment(); }

const serverFetch: typeof fetch = (input, init) => fetch(input, {
  ...init, cache: 'no-store', signal: AbortSignal.any([AbortSignal.timeout(4500), ...(init?.signal ? [init.signal] : [])]),
});
const global = { fetch: serverFetch };
const cookieSecurity = (request: Request) => ({
  httpOnly: true, secure: appOrigin(request).startsWith('https:'), sameSite: 'lax' as const, path: '/',
});

export async function authClient(request: Request) {
  const setup = config();
  if (!setup) throw new Error('Accounts are offline.');
  const jar = await cookies();
  return createServerClient(setup.url, setup.publicKey, {
    global, cookieOptions: { name: authCookie, ...cookieSecurity(request) },
    cookies: {
      getAll: () => jar.getAll(),
      setAll: updates => updates.forEach(({ name, value, options }) => jar.set(name, value, { ...options, ...cookieSecurity(request) })),
    },
  });
}

export function database(privileged = false) {
  const setup = config();
  if (!setup) throw new Error('Accounts are offline.');
  return createClient(setup.url, privileged ? setup.secretKey : setup.publicKey, {
    global, auth: { autoRefreshToken: false, persistSession: false, detectSessionInUrl: false },
  });
}

export async function currentUser(request: Request) {
  if (!config() || !(await cookies()).getAll().some(cookie => cookie.name === authCookie || cookie.name.startsWith(authCookie + '.'))) return null;
  const { data, error } = await (await authClient(request)).auth.getUser();
  if (error) {
    if (error.name === 'AuthSessionMissingError' || error.status === 401 || error.status === 403) return null;
    throw new Error('Authentication service is temporarily unavailable.');
  }
  return data.user?.email_confirmed_at ? data.user : null;
}

function sessionBinding(id: string, accessToken: string | undefined) {
  if (!accessToken || accessToken.length > 16_384) return null;
  const [,claims] = accessToken.split('.');
  if (!claims) return null;
  try {
    const { sub, session_id } = JSON.parse(Buffer.from(claims,'base64url').toString());
    if (sub !== id) return null;
    // Supabase keeps session_id stable on refresh. Older tokens can use their
    // digest within the short recent-auth window.
    return typeof session_id === 'string' && /^[a-f0-9-]{36}$/i.test(session_id)
      ? session_id : createHash('sha256').update(accessToken).digest('hex');
  } catch { return null; }
}

function signature(id: string, binding: string, expiry: string) {
  const setup = config();
  if (!setup) throw new Error('Accounts are offline.');
  return createHmac('sha256', setup.secretKey).update(`recent-auth:${id}:${binding}:${expiry}`).digest('hex');
}

export async function markFresh(request: Request, id: string, accessToken: string) {
  const binding = sessionBinding(id, accessToken);
  if (!binding) return;
  const expiry = String(Date.now() + freshSeconds * 1000);
  (await cookies()).set(freshCookie, `${expiry}.${signature(id, binding, expiry)}`, { ...cookieSecurity(request), maxAge: freshSeconds });
}

export async function isFresh(request: Request, id: string, client?: Awaited<ReturnType<typeof authClient>>) {
  const [expiry, mac] = ((await cookies()).get(freshCookie)?.value ?? '').split('.');
  if (!/^\d{13}$/.test(expiry) || +expiry <= Date.now() || !mac || !/^[a-f0-9]{64}$/.test(mac)) return false;
  const { data, error } = await (client ?? await authClient(request)).auth.getSession();
  const binding = sessionBinding(id, data.session?.access_token);
  return !error && !!binding && timingSafeEqual(Buffer.from(mac, 'hex'), Buffer.from(signature(id, binding, expiry), 'hex'));
}

export async function clearSession(request: Request) {
  const jar = await cookies();
  for (const cookie of jar.getAll()) {
    if (cookie.name === freshCookie || cookie.name === authCookie || cookie.name.startsWith(authCookie + '.')
      || cookie.name === authCookie + '-code-verifier' || cookie.name.startsWith(authCookie + '-code-verifier.')) {
      jar.set(cookie.name, '', { ...cookieSecurity(request), maxAge: 0 });
    }
  }
}
