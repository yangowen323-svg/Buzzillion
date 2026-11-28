import 'server-only';
import { createHmac, timingSafeEqual } from 'node:crypto';
import { createServerClient } from '@supabase/ssr';
import { createClient } from '@supabase/supabase-js';
import { cookies } from 'next/headers';
import { appOrigin } from './http';

const authCookie = 'buzz-auth';
const freshCookie = 'buzz-fresh';
const freshSeconds = 600;

export function config() {
  const { SUPABASE_URL: url, SUPABASE_PUBLISHABLE_KEY: publicKey, SUPABASE_SERVICE_ROLE_KEY: secretKey } = process.env;
  if (!url || !publicKey || !secretKey) return null;
  try {
    const parsed = new URL(url);
    const origin = new URL(process.env.BUZZILLION_APP_ORIGIN ?? '');
    if (origin.origin !== process.env.BUZZILLION_APP_ORIGIN || (origin.protocol !== 'https:'
      && !(origin.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(origin.hostname)))) return null;
    const local = ['127.0.0.1', 'localhost', '[::1]'].includes(parsed.hostname);
    if (parsed.protocol !== 'https:' && !(local && parsed.protocol === 'http:')) return null;
    return { url: parsed.origin, publicKey, secretKey, google: process.env.BUZZILLION_GOOGLE_AUTH === 'true' };
  } catch { return null; }
}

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

function signature(id: string, expiry: string) {
  const setup = config();
  if (!setup) throw new Error('Accounts are offline.');
  return createHmac('sha256', setup.secretKey).update(`recent-auth:${id}:${expiry}`).digest('hex');
}

export async function markFresh(request: Request, id: string) {
  const expiry = String(Date.now() + freshSeconds * 1000);
  (await cookies()).set(freshCookie, `${expiry}.${signature(id, expiry)}`, { ...cookieSecurity(request), maxAge: freshSeconds });
}

export async function isFresh(id: string) {
  const [expiry, mac] = ((await cookies()).get(freshCookie)?.value ?? '').split('.');
  if (!/^\d{13}$/.test(expiry) || +expiry <= Date.now() || !mac || !/^[a-f0-9]{64}$/.test(mac)) return false;
  return timingSafeEqual(Buffer.from(mac, 'hex'), Buffer.from(signature(id, expiry), 'hex'));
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
