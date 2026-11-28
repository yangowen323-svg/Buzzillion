import { z } from 'zod';
import { appOrigin, json, limit, problem, readJson, requestIp, sameOrigin } from '@/lib/server/http';
import { authClient, clearSession, config, currentUser, isFresh, markFresh } from '@/lib/server/supabase';

const email = z.email().max(254).transform(value => value.toLowerCase());
const password = z.string().min(10).max(128);
const input = z.discriminatedUnion('action', [
  z.object({ action: z.literal('login'), email, password: z.string().min(1).max(128) }),
  z.object({ action: z.literal('register'), email, password }),
  z.object({ action: z.literal('reset'), email }),
  z.object({ action: z.literal('password'), password }),
  z.object({ action: z.literal('google') }),
  z.object({ action: z.literal('logout') }),
]);

export async function POST(request: Request) {
  const setup = config();
  if (!setup) return problem('Accounts are offline. You can still play as a guest.', 503);
  if (!sameOrigin(request)) return problem('Request origin could not be verified.', 403);
  try {
    const parsed = input.safeParse(await readJson(request));
    if (!parsed.success) return problem('Check your email and password. New passwords need at least 10 characters.', 400);
    const data = parsed.data;
    const ip = requestIp(request);
    if (data.action !== 'logout' && (!limit('auth:all', 120, 60_000)
      || (ip && !limit('auth:ip:' + ip, 20, 60_000))
      || ('email' in data && !limit(`auth:${data.action}:${data.email}`, 5, 15 * 60_000)))) {
      return problem('Too many attempts. Try again later.', 429);
    }
    const { auth } = await authClient(request);
    const callback = new URL('/auth/callback', appOrigin(request));
    switch (data.action) {
      case 'login': {
        const { data: signed, error } = await auth.signInWithPassword({ email: data.email, password: data.password });
        if (error || !signed.user?.email_confirmed_at) return problem('Sign-in failed. Check your credentials and confirm your email.', 401);
        await markFresh(request, signed.user.id);
        return json({ next: '/profile' });
      }
      case 'register': {
        const { data: signed, error } = await auth.signUp({ email: data.email, password: data.password, options: { emailRedirectTo: callback.href } });
        if (error && error.status && error.status >= 500) return problem('Registration is temporarily unavailable.', 503);
        if (signed.session && signed.user?.email_confirmed_at) {
          await markFresh(request, signed.user.id);
          return json({ next: '/profile' });
        }
        return json({ message: 'Check your email for a confirmation link. Once confirmed, choose your username.' });
      }
      case 'reset': {
        callback.searchParams.set('flow', 'recovery');
        await auth.resetPasswordForEmail(data.email, { redirectTo: callback.href });
        return json({ message: 'If an account uses that email, a password-reset link will be sent.' });
      }
      case 'password': {
        const user = await currentUser(request);
        if (!user || !await isFresh(user.id)) return problem('Open a new password-reset link and try again.', 403);
        const { error } = await auth.updateUser({ password: data.password });
        if (error) return problem('Unable to update that password. Choose a different password and try again.', 400);
        const signedOut = await auth.signOut({ scope: 'global' }).catch(() => ({ error: true }));
        await clearSession(request);
        return json({ message: signedOut.error ? 'Password updated. This browser was signed out.' : 'Password updated. Sign in again with your new password.' });
      }
      case 'google': {
        if (!setup.google) return problem('Google sign-in is unavailable.', 404);
        const { data, error } = await auth.signInWithOAuth({ provider: 'google', options: { redirectTo: callback.href, skipBrowserRedirect: true } });
        if (error || !data.url || new URL(data.url).origin !== setup.url) return problem('Google sign-in is unavailable.', 503);
        return json({ next: data.url });
      }
      case 'logout': {
        await auth.signOut({ scope: 'local' }).catch(() => {});
        await clearSession(request);
        return json({ next: '/' });
      }
    }
  } catch (error) {
    if (error instanceof SyntaxError || error instanceof RangeError) return problem('Invalid account request.', 400);
    return problem('The account service is temporarily unavailable.', 503);
  }
}
