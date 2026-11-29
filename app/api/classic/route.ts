import { randomUUID } from 'node:crypto';
import { cookies } from 'next/headers';
import { z } from 'zod';
import type { SaveStatus } from '@/lib/account/completion';
import type { PublicGame } from '@/lib/game/engine';
import { questionFiltersSchema } from '@/lib/game/schema';
import { appOrigin, json, limit, problem, readJson, requestIp, sameOrigin } from '@/lib/server/http';
import { rateGate } from '@/lib/server/operations';
import { attachFeedbackContext } from '@/lib/server/feedback-context';
import {
  createClassicSession, localClassic, readClassicBrowser, saveClassicSession, signClassicBrowser, updateClassicSession,
} from '@/lib/server/sessions';
import { config, currentUser, database } from '@/lib/server/supabase';

export const runtime = 'nodejs';
const state = { id: z.uuid(), revision: z.number().int().min(0).max(2_147_483_647) };
const schema = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('start'), filters: questionFiltersSchema.optional() }),
  z.strictObject({ ...state, type: z.literal('submit'), answer: z.string().trim().min(1).max(120) }),
  z.strictObject({ ...state, type: z.enum(['next', 'skip', 'timeout']) }),
]);
const expired = () => problem('This match expired. Start a new game from the lobby.', 404);

function reportableGame<T extends PublicGame>(request: Request, view: T) {
  return attachFeedbackContext(request, view, { area: 'classic', matchId: view.id,
    round: view.index + 1, questionId: view.question.id });
}

export async function POST(request: Request) {
  const setup = config();
  if (!setup && !localClassic(request)) return problem('Classic is temporarily unavailable. Try again shortly.', 503);
  if (!sameOrigin(request, !!setup)) return problem('Request origin could not be verified.', 403);
  try {
    const parsed = schema.safeParse(await readJson(request));
    if (!parsed.success) return problem('Invalid game action.', 400);
    const action = parsed.data;
    const jar = await cookies();
    const secure = appOrigin(request).startsWith('https:');
    const cookie = secure ? '__Host-buzz-play' : 'buzz-play';
    const browser = readClassicBrowser(jar.get(cookie)?.value, setup?.secretKey);
    if (!limit('classic:all', 5000, 60_000)) return problem('Classic is busy. Try again shortly.', 429);
    const db = setup ? database(true) : null;
    const gate = (buckets: { key: string; max: number; seconds: number }[]) => db && setup
      ? rateGate(db, setup.secretKey, 'classic', buckets)
      : Promise.resolve(buckets.every(({ key, max, seconds }) => limit('classic:' + key, max, seconds * 1000)));

    if (action.type === 'start') {
      const ip = requestIp(request);
      if (!await gate([
        { key: 'all:starts', max: 200, seconds: 60 },
        ...(browser ? [{ key: 'starts:browser:' + browser, max: 20, seconds: 60 }] : []),
        ...(ip ? [{ key: 'starts:ip:' + ip, max: 35, seconds: 60 }] : []),
      ])) return problem('Too many new matches. Try again shortly.', 429);
      const user = db ? await currentUser(request) : null;
      const userId = user && !user.is_anonymous ? user.id : null;
      if (userId && !await gate([{ key: 'starts:account:' + userId, max: 20, seconds: 60 }])) {
        return problem('Too many new matches. Try again shortly.', 429);
      }
      const tag = browser ?? randomUUID();
      const game = await createClassicSession(db, action.filters ?? {}, { browser: tag, userId });
      if (!game) return problem('Classic is busy. Please try again shortly.', 503);
      if (!browser) jar.set(cookie, signClassicBrowser(tag, setup?.secretKey), { httpOnly: true, secure, sameSite: 'lax', path: '/' });
      return json(reportableGame(request, game));
    }

    if (!browser) return expired();
    const actionBuckets = [
      ...(db ? [{ key: 'actions:' + browser, max: 180, seconds: 60 }] : []),
      ...(action.type === 'submit' ? [{ key: 'guess:' + browser, max: 50, seconds: 10 }] : []),
    ];
    if (actionBuckets.length && !await gate(actionBuckets)) {
      return problem(action.type === 'submit' ? 'Too many guesses. Slow down and try again.' : 'Too many game actions. Try again shortly.', 429);
    }
    const match = await updateClassicSession(db, action.id, browser, action.revision, action);
    if (!match) return expired();
    if (match.view.phase !== 'results') return json(reportableGame(request, match.view));

    const owner = match.userId;
    let saveStatus: SaveStatus = owner ? 'pending' : 'local';
    let unlockedAchievements: readonly string[] | undefined;
    if (db && owner) {
      try {
        const user = await currentUser(request);
        if (user && !user.is_anonymous && user.id === owner) {
          const awards = await saveClassicSession(db, action.id, browser, owner, match.view);
          if (awards) {
            unlockedAchievements = awards;
            saveStatus = 'saved';
          }
        }
      } catch { /* The verified result remains available for an authenticated retry. */ }
    }
    return json(reportableGame(request, { ...match.view, saveStatus, ...(unlockedAchievements && { unlockedAchievements }) }));
  } catch (error) {
    if (error instanceof SyntaxError) return problem('Invalid game action.', 400);
    if (error instanceof RangeError) return problem('Game action is too large.', 413);
    return problem('Classic could not process that action. Try again.', 503);
  }
}
