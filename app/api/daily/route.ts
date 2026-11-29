import { createHmac, randomUUID } from 'node:crypto';
import { cookies } from 'next/headers';
import { z } from 'zod';
import { dailyCommand, type DailyAttempt } from '@/lib/daily/contracts';
import { normalizeAnswer } from '@/lib/game/schema';
import { dailyEnabled, dailyOffline, dailyOverview, dailyPracticeDeck, dailyRpc, DailyQuestionsUnavailable, DailyRollover, installDaily, type DailyPacket } from '@/lib/server/daily';
import { appOrigin, json, limit, problem, readJson, requestIp, sameOrigin } from '@/lib/server/http';
import { config, currentUser, database } from '@/lib/server/supabase';
import { attachFeedbackContext } from '@/lib/server/feedback-context';

export const runtime = 'nodejs';

const guestCookie = 'buzz-daily';
const guestId = z.uuid();
const rollover = () => problem('A new UTC challenge is available. Refresh to play today’s challenge.', 409);

function reportableAttempt(request: Request, attempt: DailyAttempt) {
  return attachFeedbackContext(request, attempt, { area: 'daily', matchId: attempt.id, round: attempt.round });
}

async function identity(request: Request, createGuest: boolean) {
  const [session, jar] = await Promise.all([currentUser(request), cookies()]);
  const user = session && !session.is_anonymous ? session.id : null;
  let guest = guestId.safeParse(jar.get(guestCookie)?.value).data ?? null;
  if (!guest && createGuest) {
    guest = randomUUID();
    jar.set(guestCookie, guest, {
      path: '/api/daily', httpOnly: true, secure: appOrigin(request).startsWith('https:'),
      sameSite: 'lax', maxAge: 2 * 24 * 60 * 60,
    });
  }
  return { user, guest };
}

export async function GET(request: Request) {
  if (!dailyEnabled()) return problem(dailyOffline, 503);
  if (!sameOrigin(request, false)) return problem('Request origin could not be verified.', 403);
  if (!limit('daily:read', 1500, 60_000)) return problem('Try again shortly.', 429);
  try {
    const { user, guest } = await identity(request, true);
    const overview = await dailyOverview(database(true), user, guest);
    return json({ ...overview, official: overview.official && reportableAttempt(request, overview.official),
      practice: overview.practice && reportableAttempt(request, overview.practice) });
  } catch (error) {
    if (error instanceof DailyRollover) return rollover();
    if (error instanceof DailyQuestionsUnavailable) return problem(error.message, 503);
    return problem('Daily Challenge is temporarily unavailable. Try again shortly.', 503);
  }
}

export async function POST(request: Request) {
  const setup = config();
  if (!setup || !dailyEnabled()) return problem(dailyOffline, 503);
  if (!sameOrigin(request)) return problem('Request origin could not be verified.', 403);
  if (!limit('daily:write', 3000, 60_000)) return problem('Try again shortly.', 429);
  try {
    const parsed = dailyCommand.safeParse(await readJson(request));
    if (!parsed.success) return problem('Check your challenge request and try again.', 400);
    const cmd = parsed.data;
    const entry = cmd.action === 'official' || cmd.action === 'practice';
    const { user, guest } = await identity(request, cmd.action === 'practice');
    if (cmd.action === 'official' && !user) return problem('Sign in with a verified account to play the official challenge.', 401);
    if (!user && !guest) return problem('This challenge attempt is unavailable.', 404);
    const actor = user ?? guest;
    if (!limit('daily:actor:' + actor, 120, 60_000)) return problem('Try again shortly.', 429);

    const db = database(true);
    if (entry) {
      const ip = requestIp(request);
      const key = createHmac('sha256', setup.secretKey).update('daily:start:' + (ip ?? 'shared')).digest('hex');
      if (!await dailyRpc<boolean>(db, 'mp_gate', { p_key: key, p_max: ip ? 45 : 300, p_seconds: 60 }))
        return problem('Too many attempts to start a challenge. Try again shortly.', 429);
      await installDaily(db, cmd.day);
    }
    const packet = await dailyRpc<DailyPacket>(db, 'daily_challenge_play', {
      p_user: user, p_guest: guest, p_day: entry ? cmd.day : null, p_action: cmd.action,
      p_attempt: 'attemptId' in cmd ? cmd.attemptId : null,
      p_round: 'round' in cmd ? cmd.round : null,
      p_answer: cmd.action === 'submit' ? normalizeAnswer(cmd.answer) : null,
      p_request: entry ? cmd.requestId : null,
      p_deck: cmd.action === 'practice' ? await dailyPracticeDeck(db, cmd.day) : null,
    });
    if ('attempt' in packet) return json({ attempt: reportableAttempt(request, packet.attempt) });
    if (packet.error === 'rollover') return rollover();
    if (packet.error === 'sign_in') return problem('Sign in with a verified account to play the official challenge.', 401);
    if (packet.error === 'profile') return problem('Create a player profile to play the official challenge.', 409);
    if (packet.error === 'official_first') return problem('Complete today’s official challenge to unlock practice.', 409);
    if (packet.error === 'missing') return problem('This challenge attempt is unavailable.', 404);
    if (packet.error === 'invalid') return problem('Check your challenge request and try again.', 400);
    return problem('Practice questions are temporarily unavailable.', 503);
  } catch (error) {
    if (error instanceof DailyRollover) return rollover();
    if (error instanceof DailyQuestionsUnavailable) return problem(error.message, 503);
    if (error instanceof SyntaxError || error instanceof RangeError) return problem('Invalid challenge request.', 400);
    return problem('Daily Challenge is temporarily unavailable. Try again shortly.', 503);
  }
}
