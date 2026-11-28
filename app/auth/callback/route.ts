import { authClient, config, markFresh } from '@/lib/server/supabase';
import { appOrigin, limit, requestIp } from '@/lib/server/http';

export async function GET(request: Request) {
  const origin = appOrigin(request);
  const go = (path: string) => new Response(null, {
    status: 303, headers: { Location: new URL(path, origin).href, 'Cache-Control': 'private, no-store', 'Referrer-Policy': 'no-referrer' },
  });
  const blocked = () => go('/login?notice=invalid-link');
  const ip = requestIp(request);
  if (!config() || !limit('auth:callback', 120, 60_000) || (ip && !limit('callback:' + ip, 20, 60_000))) return blocked();
  const params = new URL(request.url).searchParams;
  const token = params.get('token_hash');
  const type = params.get('type');
  const code = params.get('code');
  try {
    const { auth } = await authClient(request);
    const result = token && /^[\w.~+-]{8,512}$/.test(token) && (type === 'email' || type === 'signup' || type === 'recovery')
      ? await auth.verifyOtp({ token_hash: token, type })
      : code && /^[\w.-]{8,200}$/.test(code) ? await auth.exchangeCodeForSession(code) : null;
    if (!result || result.error || !result.data.user?.email_confirmed_at) return blocked();
    await markFresh(request, result.data.user.id);
    return go(type === 'recovery' || params.get('flow') === 'recovery' ? '/reset-password?verified=1' : '/profile');
  } catch { return blocked(); }
}
