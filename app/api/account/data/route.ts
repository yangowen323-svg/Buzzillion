import { z } from 'zod';
import { guestMatchInput, preferencesInput, profileInput } from '@/lib/account/contracts';
import { json, limit, problem, readJson, sameOrigin } from '@/lib/server/http';
import { minute, rateGate } from '@/lib/server/operations';
import { authClient, clearSession, config, currentUser, database, isFresh } from '@/lib/server/supabase';
import { exportPlayer, extendedAchievements, playerData, preferencesFor, profileFor, savePreferences } from '@/lib/server/players';

const query = z.object({
  part: z.enum(['viewer', 'overview', 'history', 'achievements', 'export']).default('viewer'),
  page: z.string().regex(/^[1-9][0-9]{0,4}$/).transform(Number).optional(),
});
const commands = z.discriminatedUnion('action', [
  profileInput.extend({ action: z.literal('profile') }),
  z.object({ action: z.literal('preferences'), preferences: preferencesInput }),
  z.object({ action: z.literal('import'), preferences: preferencesInput, history: z.array(guestMatchInput).max(100) }),
  z.object({ action: z.literal('delete'), confirmation: z.string().max(20) }),
]);

export async function GET(request: Request) {
  const setup = config();
  if (!setup) return json({ state: 'offline' });
  const parsed = query.safeParse(Object.fromEntries(new URL(request.url).searchParams));
  if (!parsed.success) return problem('Invalid profile request.', 400);
  const { part, page } = parsed.data;
  try {
    const user = await currentUser(request);
    if (!user) return part === 'viewer' ? json({ state: 'guest' }) : problem('Sign in to continue.', 401);
    if (!limit('account:read:' + user.id, 90, 60_000)) return problem('Too many requests.', 429);
    const db = await authClient(request);
    const profile = await profileFor(db, user.id);
    if (!profile && part !== 'export') return part === 'viewer'
      ? json({ state: 'onboarding', preferences: null }) : problem('Choose a username first.', 409);
    if (part === 'viewer') {
      return json({ state: 'account', profile, preferences: await preferencesFor(db, user.id) });
    }
    if (part === 'export') {
      if (!await rateGate(database(true), setup.secretKey, 'account', [minute('export:' + user.id, 2)])) {
        return problem('Try exporting again in a minute.', 429);
      }
      const data = await exportPlayer(db, user.id);
      return new Response(JSON.stringify({ account: { id: user.id, email: user.email, createdAt: user.created_at }, ...data }, null, 2), {
        headers: { 'Content-Type': 'application/json', 'Content-Disposition': 'attachment; filename="buzzillion-account.json"', 'Cache-Control': 'private, no-store' },
      });
    }
    if (part === 'achievements') {
      const [overview, achievements] = await Promise.all([
        playerData(db, user.id, 'overview', 1), extendedAchievements(user.id),
      ]);
      return json({ ...overview, extendedAchievements: achievements });
    }
    return json(await playerData(db, user.id, part, page ?? 1));
  } catch { return problem('Player data is temporarily unavailable.', 503); }
}

export async function POST(request: Request) {
  const setup = config();
  if (!setup) return problem('Accounts are offline. You can still play as a guest.', 503);
  if (!sameOrigin(request)) return problem('Request origin could not be verified.', 403);
  try {
    const parsed = commands.safeParse(await readJson(request, 24_000));
    if (!parsed.success) return problem('Check your account settings. Usernames use 3–20 letters, numbers or underscores, starting with a letter.', 400);
    const user = await currentUser(request);
    if (!user) return problem('Sign in to continue.', 401);
    const data = parsed.data;
    const db = database(true);
    const buckets = [minute('write:' + user.id, 20)];
    if (data.action === 'delete' || data.action === 'import') buckets.push(minute(data.action + ':' + user.id, 5));
    if (!await rateGate(db, setup.secretKey, 'account', buckets)) return problem('Too many changes. Try again later.', 429);
    if (data.action === 'profile') {
      const { error } = await db.from('profiles').upsert({
        user_id: user.id, username: data.username, avatar: data.avatar, visibility: data.visibility, created_at: user.created_at,
      });
      if (error?.code === '23505') return problem('That username is already taken.', 409);
      if (error) throw error;
      return json({ message: 'Profile saved.' });
    }
    if (data.action === 'delete') {
      if (!await isFresh(request,user.id)) return problem('Sign in again before deleting your account.', 403);
      const profile = await profileFor(db, user.id);
      if (data.confirmation !== (profile?.username ?? 'DELETE')) return problem('The confirmation does not match.', 400);
      const { error } = await db.auth.admin.deleteUser(user.id);
      if (error) throw error;
      await clearSession(request);
      return json({ next: '/' });
    }
    if (data.action === 'import') {
      const { error } = await db.rpc('import_guest_history', { p_user: user.id, p_rows: data.history.map(row => ({
        id: row.id, played_at: row.playedAt, score: row.score, correct: row.correct,
      })) });
      if (error) throw error;
    }
    await savePreferences(db, user.id, data.preferences);
    return json({ message: data.action === 'import' ? 'Preferences and private browser history imported.' : 'Preferences saved.' });
  } catch (error) {
    if (error instanceof SyntaxError || error instanceof RangeError) return problem('Invalid player request.', 400);
    return problem('Unable to update your account right now.', 503);
  }
}
