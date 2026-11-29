import { createHmac } from 'node:crypto';
import { queueCommand } from '@/lib/competitive/contracts';
import { privateDeck } from '@/lib/multiplayer/deck';
import { json, limit, problem, readJson, requestIp, sameOrigin } from '@/lib/server/http';
import { sampleQuestions } from '@/lib/server/question-repository';
import { authClient, config, database } from '@/lib/server/supabase';
import { loadBank } from '@/lib/server/wiki-bank';

export const runtime = 'nodejs';

export async function POST(request: Request) {
  const setup = config();
  if (!setup) return problem('Public matchmaking is offline.', 503);
  if (!sameOrigin(request)) return problem('Request origin could not be verified.', 403);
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
    async function gate(key: string, max: number, seconds = 60) {
      const id = createHmac('sha256', setup!.secretKey).update('queue:' + key).digest('hex');
      const { data, error } = await db.rpc('mp_gate', { p_key: id, p_max: max, p_seconds: seconds });
      if (error) throw new Error('Queue rate storage is unavailable.');
      return data === true;
    }

    const { auth } = await authClient(request);
    const claims = await auth.getClaims();
    let actor = claims.data?.claims.sub;
    let guest = claims.data?.claims.is_anonymous === true;
    if (!actor) {
      if (command.action === 'status') return json({ state: 'idle' });
      if (command.action !== 'join' || command.mode === 'ranked')
        return problem('Sign in with a verified account to play Ranked.', 401);
      if (!command.name) return problem('Enter a display name for Casual.', 400);
      if (!(await gate(ip ? 'guest:' + ip : 'guest', ip ? 10 : 120)))
        return problem('Too many guest sessions. Try again later.', 429);
      const signed = await auth.signInAnonymously();
      if (signed.error || !signed.data.user?.is_anonymous)
        return problem('Guest Casual is unavailable. Sign in or try again later.', 503);
      actor = signed.data.user.id;
      guest = true;
    }
    if (changing && !(await gate('action:' + actor, 18)))
      return problem('Too many queue changes. Try again shortly.', 429);
    if (!changing && !(await gate('poll:' + actor, 36)))
      return problem('Too many queue requests. Try again shortly.', 429);

    if (guest && command.action === 'join') {
      if (command.mode === 'ranked') return problem('Sign in with a verified account to play Ranked.', 403);
      if (!command.name) return problem('Enter a display name for Casual.', 400);
    } else if (!guest && (command.action === 'join' || command.action === 'accept')) {
      const verified = await auth.getUser();
      if (verified.error || verified.data.user?.id !== actor || !verified.data.user.email_confirmed_at)
        return problem('Confirm your account email before matchmaking.', 403);
    }

    let payload: object = command.action === 'join' && !guest ? { ...command, loadout: undefined } : command;
    if (command.action === 'join' && command.mode === 'ranked' && (await loadBank()).source !== 'wiki')
      return problem('Ranked is offline until a fresh, verified question bank is installed.', 503);
    if (command.action === 'accept') {
      const bank = await loadBank();
      if (bank.questions.length < 7) return problem('Verified public-match questions are currently unavailable.', 503);
      payload = { ...command, deck: privateDeck(sampleQuestions(bank.questions, 7, {})),
        enhDeck: bank.questions.length>=10 ? privateDeck(sampleQuestions(bank.questions,10,{})) : null, bank: bank.source };
    }
    const result = await db.rpc('queue_action', { p_actor: actor, p_guest: guest, p_action: command.action, p_data: payload });
    if (result.error) throw new Error('Queue operation failed.');
    if (await gate('maintenance', 1, 120).catch(() => false)) {
      // Maintenance runs after the actor transaction. Failure is recoverable on later requests.
      await db.rpc('queue_cleanup');
    }
    return json(result.data);
  } catch (error) {
    if (error instanceof SyntaxError || error instanceof RangeError) return problem('Invalid matchmaking request.', 400);
    return problem('Matchmaking is temporarily unavailable.', 503);
  }
}
