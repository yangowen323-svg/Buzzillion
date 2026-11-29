import { z } from 'zod';
import { registrationOpen } from '@/lib/beta/config';
import { appOrigin, json, limit, problem, readJson, requestIp, sameOrigin } from '@/lib/server/http';
import { minute, operationLog, rateGate } from '@/lib/server/operations';
import { authClient, clearSession, config, currentUser, database, isFresh, markFresh } from '@/lib/server/supabase';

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
const signupMessage = 'Check your email for a confirmation link. Once confirmed, choose your username.';
const resetMessage = 'If an account uses that email, a password-reset link will be sent.';

export async function POST(request: Request) {
  const setup = config();
  if (!setup) return problem('Accounts are offline. You can still play as a guest.', 503);
  if (!sameOrigin(request)) return problem('Request origin could not be verified.', 403);
  let action: z.infer<typeof input>['action'] | undefined;
  try {
    const parsed = input.safeParse(await readJson(request));
    if (!parsed.success) return problem('Check your email and password. New passwords need at least 10 characters.', 400);
    const data = parsed.data;
    action = data.action;
    if (data.action === 'register' && !registrationOpen()) return problem('Account registration is closed.', 403);
    if (data.action === 'google' && (!setup.google || !registrationOpen())) return problem('Google sign-in is unavailable.', 404);
    const ip = requestIp(request);
    if (data.action !== 'logout' && (!limit('auth:burst', 180, 60_000) || !await rateGate(database(true), setup.secretKey, 'auth', [
      minute('all', 120),
      ...(ip ? [minute('ip:' + ip, 20)] : []),
      ...('email' in data ? [{ key: `email:${data.action}:${data.email}`, max: 5, seconds: 900 }] : []),
    ]))) {
      operationLog({ event: 'auth_throttled', action });
      return problem('Too many attempts. Try again later.', 429);
    }
    const client = await authClient(request);
    const { auth } = client;
    const callback = new URL('/auth/callback', appOrigin(request));
    switch (data.action) {
      case 'login': {
        const { data: signed, error } = await auth.signInWithPassword({ email: data.email, password: data.password });
        if (error || !signed.user?.email_confirmed_at || !signed.session || signed.user.is_anonymous) {
          if (signed.session) {
            await auth.signOut({ scope: 'local' }).catch(() => {});
            await clearSession(request);
          }
          operationLog({ event: (error?.status ?? 0) >= 500 ? 'auth_unavailable' : 'auth_rejected', action });
          return problem('Sign-in failed. Check your credentials and confirm your email.', 401);
        }
        await markFresh(request, signed.user.id, signed.session.access_token);
        return json({ next: '/profile' });
      }
      case 'register': {
        const outcome = await auth.signUp({ email: data.email, password: data.password, options: { emailRedirectTo: callback.href } }).catch(() => null);
        if (outcome?.data.session) {
          await auth.signOut({ scope: 'local' }).catch(() => {});
          await clearSession(request);
        }
        if (!outcome || outcome.error || outcome.data.session) {
          operationLog({ event: !outcome || outcome.data.session || (outcome.error?.status ?? 0) >= 500 ? 'auth_unavailable' : 'auth_rejected', action });
        }
        return json({ message: signupMessage });
      }
      case 'reset': {
        callback.searchParams.set('flow', 'recovery');
        const outcome = await auth.resetPasswordForEmail(data.email, { redirectTo: callback.href }).catch(() => null);
        if (!outcome || outcome.error) {
          operationLog({ event: !outcome || (outcome.error?.status ?? 0) >= 500 ? 'auth_unavailable' : 'auth_rejected', action });
        }
        return json({ message: resetMessage });
      }
      case 'password': {
        const user = await currentUser(request);
        if (!user || !await isFresh(request,user.id,client)) return problem('Open a new password-reset link and try again.', 403);
        if (!await rateGate(database(true), setup.secretKey, 'auth-password', [minute('actor:' + user.id, 5)])) {
          operationLog({ event: 'auth_throttled', action });
          return problem('Too many attempts. Try again later.', 429);
        }
        const { error } = await auth.updateUser({ password: data.password });
        if (error) {
          operationLog({ event: (error.status ?? 0) >= 500 ? 'auth_unavailable' : 'auth_rejected', action });
          return problem('Unable to update that password. Choose a different password and try again.', 400);
        }
        const signedOut = await auth.signOut({ scope: 'global' }).catch(() => ({ error: true }));
        await clearSession(request);
        return json({ message: signedOut.error ? 'Password updated. This browser was signed out.' : 'Password updated. Sign in again with your new password.' });
      }
      case 'google': {
        const { data, error } = await auth.signInWithOAuth({ provider: 'google', options: { redirectTo: callback.href, skipBrowserRedirect: true } });
        if (error || !data.url || new URL(data.url).origin !== setup.url) {
          operationLog({ event: 'auth_unavailable', action });
          return problem('Google sign-in is unavailable.', 503);
        }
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
    if (action) operationLog({ event: 'auth_unavailable', action });
    return problem('The account service is temporarily unavailable.', 503);
  }
}
