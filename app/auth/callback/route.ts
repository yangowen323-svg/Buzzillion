import { createHmac, timingSafeEqual } from 'node:crypto';
import type { AuthResponse } from '@supabase/supabase-js';
import { cookies } from 'next/headers';
import { appOrigin, limit, requestIp, sameOrigin } from '@/lib/server/http';
import { minute, operationLog, rateGate } from '@/lib/server/operations';
import { authClient, clearSession, config, database, markFresh } from '@/lib/server/supabase';

const linkCookie = 'buzz-email-link';
const linkSeconds = 600;
const tokenPattern = /^[\w.~+-]{8,512}$/;
type EmailLink = { token: string; type: 'email' | 'signup' | 'recovery' };

function linkType(value: unknown): value is EmailLink['type'] {
  return value === 'email' || value === 'signup' || value === 'recovery';
}
function redirect(path: string, origin?: string) {
  return new Response(null, {
    status: 303,
    headers: {
      Location: origin ? new URL(path, origin).href : path,
      'Cache-Control': 'private, no-store',
      'Referrer-Policy': 'no-referrer',
    },
  });
}
const blocked = (origin?: string) => redirect('/login?notice=invalid-link', origin);
const failure = (event: 'auth_rejected' | 'auth_unavailable' | 'auth_throttled') => operationLog({ event, action: 'callback' });
const callbackCookie = (origin: string) => ({
  httpOnly: true, secure: origin.startsWith('https:'), sameSite: 'strict' as const, path: '/auth/callback',
});
const linkSignature = (secret: string, payload: string) =>
  createHmac('sha256', secret).update('email-link:' + payload).digest('hex');

async function takeLink(origin: string, secret: string): Promise<EmailLink | null> {
  const jar = await cookies();
  const value = jar.get(linkCookie)?.value;
  if (!value) return null;
  jar.set(linkCookie, '', { ...callbackCookie(origin), maxAge: 0 });
  const [payload, signature, extra] = value.split('.');
  if (extra || !payload || payload.length > 1000 || !/^[a-f0-9]{64}$/.test(signature ?? '')) return null;
  if (!timingSafeEqual(Buffer.from(signature, 'hex'), Buffer.from(linkSignature(secret, payload), 'hex'))) return null;
  const { token, type, expiry } = JSON.parse(Buffer.from(payload, 'base64url').toString());
  if (typeof token !== 'string' || !tokenPattern.test(token) || !linkType(type) ||
    typeof expiry !== 'number' || expiry <= Date.now()) return null;
  return { token, type };
}

async function allowCallback(request: Request, secret: string, stage: 'link' | 'verify' | 'pkce', credential: string) {
  const ip = requestIp(request);
  const allowed = limit('auth:callback:burst', 180, 60_000) && await rateGate(database(true), secret, 'auth-callback', [
    minute('all:' + stage, 120),
    minute(ip ? 'ip:' + stage + ':' + ip : 'all:' + stage + ':unassigned', ip ? 20 : 120),
    minute(stage + ':credential:' + credential, 5),
  ]);
  if (!allowed) failure('auth_throttled');
  return allowed;
}

async function finish(request: Request, origin: string, exchange: (client: Awaited<ReturnType<typeof authClient>>) =>
  Promise<AuthResponse>, recovery: boolean) {
  const client = await authClient(request);
  const { data, error } = await exchange(client);
  if (error || !data.user?.email_confirmed_at || !data.session || data.user.is_anonymous) {
    if (data.session) {
      await client.auth.signOut({ scope: 'local' }).catch(() => {});
      await clearSession(request);
    }
    failure((error?.status ?? 0) >= 500 ? 'auth_unavailable' : 'auth_rejected');
    return blocked(origin);
  }
  await markFresh(request, data.user.id, data.session.access_token);
  return redirect(recovery ? '/reset-password?verified=1' : '/profile', origin);
}

export async function GET(request: Request) {
  const setup = config();
  if (!setup) return blocked();
  const origin = appOrigin(request);
  const mode = request.headers.get('sec-fetch-mode');
  if (mode && mode !== 'navigate') return blocked(origin);
  const params = new URL(request.url).searchParams;
  const token = params.get('token_hash');
  const type = params.get('type');
  const code = params.get('code');
  try {
    if (token && tokenPattern.test(token) && linkType(type) && !code) {
      if (!await allowCallback(request, setup.secretKey, 'link', token)) return blocked(origin);
      // A GET may come from a mail scanner or an unsolicited navigation. The
      // browser exchanges the email credential only after a same-origin form POST.
      const payload = Buffer.from(JSON.stringify({ token, type, expiry: Date.now() + linkSeconds * 1000 })).toString('base64url');
      (await cookies()).set(linkCookie, payload + '.' + linkSignature(setup.secretKey, payload), {
        ...callbackCookie(origin), maxAge: linkSeconds,
      });
      return redirect('/auth/confirm', origin);
    }
    if (!token && code && /^[\w.-]{8,200}$/.test(code) && await allowCallback(request, setup.secretKey, 'pkce', code)) {
      return await finish(request, origin, ({ auth }) => auth.exchangeCodeForSession(code), params.get('flow') === 'recovery');
    }
    return blocked(origin);
  } catch {
    failure('auth_unavailable');
    return blocked(origin);
  }
}

export async function POST(request: Request) {
  const setup = config();
  if (!setup) return blocked();
  const origin = appOrigin(request);
  const suppliedOrigin = request.headers.get('origin');
  // The no-referrer document policy can suppress Origin on a native form POST.
  const sameOriginNavigation = request.headers.get('sec-fetch-site') === 'same-origin'
    && request.headers.get('sec-fetch-mode') === 'navigate' && (!suppliedOrigin || suppliedOrigin === 'null');
  if (!sameOrigin(request) && !sameOriginNavigation) return blocked(origin);
  try {
    const link = await takeLink(origin, setup.secretKey);
    if (!link || !await allowCallback(request, setup.secretKey, 'verify', link.token)) return blocked(origin);
    return await finish(request, origin, ({ auth }) => auth.verifyOtp({ token_hash: link.token, type: link.type }), link.type === 'recovery');
  } catch {
    failure('auth_unavailable');
    return blocked(origin);
  }
}
