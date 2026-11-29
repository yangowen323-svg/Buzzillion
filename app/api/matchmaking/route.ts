import { createHmac } from 'node:crypto';
import { queueCommand } from '@/lib/competitive/contracts';
import { privateDeck } from '@/lib/multiplayer/deck';
import { json, limit, problem, readJson, requestIp, sameOrigin } from '@/lib/server/http';
import { minute, operationLog, rateGate } from '@/lib/server/operations';
import { sampleQuestions } from '@/lib/server/question-repository';
import { loadSelectionQuestions, multiplayerSelectionContext } from '@/lib/server/question-selection';
import { authClient, config, database } from '@/lib/server/supabase';

export const runtime = 'nodejs';

export async function POST(request: Request) {
  const setup = config();
  if (!setup) return problem('Public matchmaking is offline.', 503);
  if (!sameOrigin(request)) return problem('Request origin could not be verified.', 403);
  let stage: 'rate' | 'guest_auth' | 'verification' | 'question_bank' | 'queue' = 'rate';
  try {
    const parsed = queueCommand.safeParse(await readJson(request));
    if (!parsed.success) return problem('Invalid matchmaking request.', 400);
    const command = parsed.data;
    const changing = command.action !== 'status';
    const ip = requestIp(request);
    if (!limit('queue:all', 3600, 60_000) ||
        (changing && ip && !limit('queue:ip:' + ip, 45, 60_000))) {
      return problem('Too many queue requests. Try again shortly.', 429);
    }
    const db = database(true);
    if (changing && !await rateGate(db, setup.secretKey, 'queue-entry', [minute('all', 1200), ...(ip ? [minute('ip:' + ip,45)] : [])])) {
      return problem('Too many queue requests. Try again shortly.', 429);
    }
    async function gate(key: string, max: number, seconds = 60) {
      const id = createHmac('sha256', setup!.secretKey).update('queue:' + key).digest('hex');
      const { data, error } = await db.rpc('mp_gate', { p_key: id, p_max: max, p_seconds: seconds });
      if (error) throw new Error('Queue rate storage is unavailable.');
      return data === true;
    }

    stage = 'verification';
    const { auth } = await authClient(request);
    const claims = await auth.getClaims();
    if (claims.error && ((claims.error.status ?? 0) >= 500 || claims.error.name === 'AuthRetryableFetchError')) {
      throw new Error('Queue authentication is unavailable.');
    }
    let actor = claims.data?.claims.sub;
    let guest = claims.data?.claims.is_anonymous === true;
    if (!actor) {
      if (command.action === 'status') return json({ state: 'idle' });
      if (command.action !== 'join' || command.mode === 'ranked')
        return problem('Sign in with a verified account to play Ranked.', 401);
      if (!command.name) return problem('Enter a display name for Casual.', 400);
      stage = 'rate';
      if (!(await gate(ip ? 'guest:' + ip : 'guest', ip ? 10 : 120)))
        return problem('Too many guest sessions. Try again later.', 429);
      stage = 'guest_auth';
      const signed = await auth.signInAnonymously();
      if (signed.error || !signed.data.user?.is_anonymous) {
        operationLog({ event: 'matchmaking_unavailable', stage });
        return problem('Guest Casual is unavailable. Sign in or try again later.', 503);
      }
      actor = signed.data.user.id;
      guest = true;
    }
    stage = 'rate';
    if (changing && !(await gate('action:' + actor, 18)))
      return problem('Too many queue changes. Try again shortly.', 429);
    if (!changing && !(await gate('poll:' + actor, 36)))
      return problem('Too many queue requests. Try again shortly.', 429);

    if (guest && command.action === 'join') {
      if (command.mode === 'ranked') return problem('Sign in with a verified account to play Ranked.', 403);
      if (!command.name) return problem('Enter a display name for Casual.', 400);
    } else if (!guest && (command.action === 'join' || command.action === 'accept')) {
      stage = 'verification';
      const verified = await auth.getUser();
      if (verified.error && ((verified.error.status ?? 0) >= 500 || verified.error.name === 'AuthRetryableFetchError')) {
        throw new Error('Queue authentication is unavailable.');
      }
      if (verified.error || verified.data.user?.id !== actor || !verified.data.user.email_confirmed_at)
        return problem('Confirm your account email before matchmaking.', 403);
    }

    stage = 'question_bank';
    let payload: object = command.action === 'join' && !guest ? { ...command, loadout: undefined } : command;
    if (command.action === 'join' && command.mode === 'ranked' && (await loadSelectionQuestions(db, 'ranked')).length < 7) {
      operationLog({ event: 'matchmaking_unavailable', stage });
      return problem('Ranked is offline until a fresh, verified question bank is installed.', 503);
    }
    if (command.action === 'accept') {
      const context = await multiplayerSelectionContext(db, actor, { offer: command.offer });
      if (context) {
        const ranked = context.mode === 'ranked';
        const enhanced = context.mode === 'casual-enhanced';
        const questions = await loadSelectionQuestions(db, ranked ? 'ranked' : 'standard');
        const count = enhanced ? 10 : 7;
        if (questions.length >= count) {
          const deck = privateDeck(sampleQuestions(questions, count, {}, undefined, context.recent));
          payload = { ...command, [enhanced ? 'enhDeck' : 'deck']: deck, bank: ranked ? 'wiki' : undefined };
        }
      }
    }
    stage = 'queue';
    const result = await db.rpc('queue_action', { p_actor: actor, p_guest: guest, p_action: command.action, p_data: payload });
    if (result.error) throw new Error('Queue operation failed.');
    if (result.data?.notice === 'question_bank') operationLog({ event: 'matchmaking_unavailable', stage: 'question_bank' });
    else if (!result.data || result.data.notice === 'unavailable') operationLog({ event: 'matchmaking_unavailable', stage });
    if (await gate('maintenance', 1, 120).catch(() => false)) {
      // Maintenance runs after the actor transaction. Failure is recoverable on later requests.
      const { error } = await db.rpc('queue_cleanup');
      if (error) operationLog({ event: 'matchmaking_unavailable', stage: 'cleanup' });
    }
    return json(result.data);
  } catch (error) {
    if (error instanceof SyntaxError || error instanceof RangeError) return problem('Invalid matchmaking request.', 400);
    operationLog({ event: 'matchmaking_unavailable', stage });
    return problem('Matchmaking is temporarily unavailable.', 503);
  }
}
