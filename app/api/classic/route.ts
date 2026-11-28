import { randomUUID } from 'node:crypto';
import { cookies } from 'next/headers';
import { z } from 'zod';
import { questionFiltersSchema } from '@/lib/game/schema';
import { createClassicSession, updateClassicSession } from '@/lib/server/sessions';
import { appOrigin, json, limit, problem, readJson, requestIp, sameOrigin } from '@/lib/server/http';
import { authClient, currentUser } from '@/lib/server/supabase';
import { profileFor, recordVerifiedMatch } from '@/lib/server/players';
import type { SaveStatus } from '@/lib/account/completion';

export const runtime = 'nodejs';
const cookie = 'buzz-play';
const state = { id: z.uuid(), revision: z.number().int().nonnegative() };
const schema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('start'), filters: questionFiltersSchema.optional() }),
  z.object({ ...state, type: z.literal('submit'), answer: z.string().trim().min(1).max(120) }),
  z.object({ ...state, type: z.enum(['next', 'skip', 'timeout']) }),
]);

export async function POST(request: Request) {
  if (!sameOrigin(request, false)) return problem('Request origin could not be verified.', 403);
  try {
    const parsed = schema.safeParse(await readJson(request));
    if (!parsed.success) return problem('Invalid game action.', 400);
    const action = parsed.data;
    const jar = await cookies();
    const browser = z.uuid().safeParse(jar.get(cookie)?.value).data;
    if (!limit('classic:all', 5000, 60_000)) return problem('Classic is busy. Try again shortly.', 429);
    if (action.type === 'start') {
      const ip = requestIp(request);
      if (!limit('classic:starts', 200, 60_000) || (browser && !limit('classic:browser:' + browser, 20, 60_000))
        || (ip && !limit('classic:ip:' + ip, 35, 60_000))) return problem('Too many new matches. Try again shortly.', 429);
      const user = await currentUser(request);
      const userId = user && await profileFor(await authClient(request), user.id) ? user.id : null;
      if (userId && !limit('classic:account:' + userId, 20, 60_000)) return problem('Too many new matches. Try again shortly.', 429);
      const tag = browser ?? randomUUID();
      const game = await createClassicSession(action.filters ?? {}, { browser: tag, userId });
      if (!game) return problem('Classic is busy. Please try again shortly.', 503);
      if (!browser) jar.set(cookie, tag, { httpOnly: true, secure: appOrigin(request).startsWith('https:'), sameSite: 'lax', path: '/' });
      return json(game);
    }
    if (!browser) return problem('This match expired. Start a new game from the lobby.', 404);
    if (action.type === 'submit' && !limit('classic:guess:' + browser, 50, 10_000)) return problem('Too many guesses. Slow down and try again.', 429);
    const match = updateClassicSession(action.id, browser, action.revision, action);
    if (!match) return problem('This match expired. Start a new game from the lobby.', 404);
    if (match.view.phase !== 'results') return json(match.view);
    const record = match.result;
    let saveStatus: SaveStatus = record ? 'pending' : 'local';
    if (record) {
      // Authenticate before joining a pending write so a signed-out browser cannot finalize it.
      try {
        if ((await currentUser(request))?.id === record.userId) {
          saveStatus = await match.completion.commit(() => recordVerifiedMatch(record));
        }
      } catch { /* The results remain available and the browser can retry. */ }
    }
    return json({ ...match.view, saveStatus,
      ...(saveStatus === 'saved' && { unlockedAchievements: match.completion.unlockedAchievements }),
    });
  } catch (error) {
    if (error instanceof SyntaxError) return problem('Invalid game action.', 400);
    if (error instanceof RangeError) return problem('Game action is too large.', 413);
    return problem('Classic could not process that action. Try again.', 503);
  }
}
