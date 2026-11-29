import { createHmac, randomInt } from 'node:crypto';
import { after } from 'next/server';
import { normalizeAnswer } from '@/lib/game/schema';
import { alphabet, roomCommand, type RoomCommand, type RoomView } from '@/lib/multiplayer/contracts';
import { filterDeck, privateDeck } from '@/lib/multiplayer/deck';
import { json, limit, problem, readJson, requestIp, sameOrigin } from '@/lib/server/http';
import { operationLog } from '@/lib/server/operations';
import { authClient, config, database } from '@/lib/server/supabase';
import { sampleQuestions } from '@/lib/server/question-repository';
import { loadSelectionQuestions, multiplayerSelectionContext } from '@/lib/server/question-selection';
import { multiplayerData } from '@/lib/server/players';
import { attachFeedbackContext } from '@/lib/server/feedback-context';

export const runtime = 'nodejs';
type Packet = { view?: RoomView; notice?: string; error?: string; left?: boolean };
function code() {
  return Array.from({ length: 6 }, () => alphabet[randomInt(alphabet.length)]).join('');
}

export async function POST(request: Request) {
  const setup = config();
  if (!setup) return problem('Private rooms require a configured Supabase project.', 503);
  if (!sameOrigin(request)) return problem('Request origin could not be verified.', 403);
  try {
    const input = roomCommand.safeParse(await readJson(request));
    if (!input.success) return problem('Check the room details and try again.', 400);
    const cmd = input.data;
    const entry = cmd.action === 'create' || cmd.action === 'join' || cmd.action === 'solo';
    const ip = requestIp(request);
    // Bound unauthenticated request work before reaching Auth or the database.
    if (
      !limit('mp:requests', 5000, 60_000) ||
      (entry && !limit('mp:entry', 180, 60_000)) ||
      (entry && ip && !limit('mp:entry:' + ip, 30, 60_000))
    )
      return problem('Too many requests. Try again shortly.', 429);

    const db = database(true);
    async function gate(key: string, max: number, seconds: number) {
      const hashed = createHmac('sha256', setup!.secretKey)
        .update('mp:' + key)
        .digest('hex');
      const { data, error } = await db.rpc('mp_gate', { p_key: hashed, p_max: max, p_seconds: seconds });
      if (error) throw new Error('Room rate storage is unavailable.');
      return data === true;
    }
    if (entry && !(await gate(ip ? 'entry:' + ip : 'shared-entry', ip ? 30 : 180, 60))) {
      return problem('Too many attempts to enter a room. Try again in a minute.', 429);
    }

    const { auth } = await authClient(request);
    const claims = await auth.getClaims();
    let actor = claims.data?.claims.sub;
    let guest = claims.data?.claims.is_anonymous === true;
    if (!actor && entry) {
      const { data, error } = await auth.signInAnonymously();
      if (error || !data.user?.is_anonymous)
        return problem('Could not start a guest session. Sign in or try again later.', 503);
      actor = data.user.id;
      guest = true;
    }
    if (!actor) return problem('Your room session ended. Rejoin using the invitation code.', 401);
    if (entry && !guest) {
      const { data, error } = await auth.getUser();
      if (error || !data.user?.email_confirmed_at || data.user.id !== actor)
        return problem('Confirm your account email to join signed in.', 403);
    }
    if (entry && !(await gate('actor:' + cmd.action + ':' + actor, cmd.action === 'join' ? 12 : 5, 60))) {
      return problem('Too many room attempts. Try again in a minute.', 429);
    }
    if (entry && (await gate('cleanup', 1, 60))) {
      await db.rpc('mp_cleanup');
    }

    async function action(kind: RoomCommand['action'], roomId: string | null, data: object): Promise<Packet> {
      const result = await db.rpc('mp_action', {
        p_actor: actor,
        p_guest: guest,
        p_action: kind,
        p_room: roomId,
        p_data: data,
      });
      if (result.error) throw new Error('Room operation failed.');
      return result.data as Packet;
    }

    let packet: Packet | undefined;
    if (cmd.action === 'solo') {
      const [questions, context] = await Promise.all([
        loadSelectionQuestions(db, 'standard'), multiplayerSelectionContext(db, actor, null),
      ]);
      if (questions.length < 10) return problem('Enhanced questions are currently unavailable.',503);
      const deck = privateDeck(sampleQuestions(questions, 10, {}, undefined, context?.recent));
      for (let attempt=0;attempt<4;attempt++) {
        const {data,error}=await db.rpc('enh_solo',{p_actor:actor,p_guest:guest,p_code:code(),
          p_request:cmd.requestId,p_loadout:cmd.loadout,p_deck:deck});
        if (!error) { packet=data; break; }
        if (error.code!=='23505') throw new Error('Solo creation failed.');
      }
    } else if (cmd.action === 'create') {
      for (let attempt = 0; attempt < 4; attempt++) {
        const result = await db.rpc('mp_create', {
          p_actor: actor,
          p_guest: guest,
          p_name: cmd.name,
          p_code: code(),
          p_request: cmd.requestId,
          p_settings: cmd.settings,
        });
        if (!result.error) {
          packet = result.data as Packet;
          break;
        }
        if (result.error.code !== '23505') throw new Error('Room creation failed.');
      }
    } else if (cmd.action === 'start') {
      const current = await action('sync', cmd.roomId, {});
      const room = current.view;
      if (!room) packet = current;
      else if (room.host !== room.me || room.phase !== 'lobby') packet = { view: room, notice: 'host_only' };
      else if (room.version !== cmd.version) packet = { view: room, notice: 'stale' };
      else {
        const [questions, context] = await Promise.all([
          loadSelectionQuestions(db, 'standard'), multiplayerSelectionContext(db, actor, { room: cmd.roomId }),
        ]);
        const available = filterDeck(questions, room.settings.filters);
        if (available.length < room.settings.rounds) packet = { view: room, notice: 'deck_unavailable' };
        else {
          const deck = privateDeck(sampleQuestions(available, room.settings.rounds, {}, undefined, context?.recent));
          packet = await action('start', cmd.roomId, { version: cmd.version, deck });
        }
      }
    } else {
      packet = await action(
        cmd.action,
        'roomId' in cmd ? cmd.roomId : null,
        cmd.action === 'submit' ? { round: cmd.round, answer: normalizeAnswer(cmd.answer) } : cmd,
      );
    }
    if (!packet) return problem('Could not allocate a room code. Try again.', 503);
    if (packet.error === 'invalid_settings')
      return problem('These room settings are unavailable. Guest hosts must allow guests.', 400);
    if (packet.error || (!packet.view && !packet.left)) return problem('That room is unavailable.', 404);
    if (packet.view) {
      const view = packet.view;
      const question = view.question ?? (view.phase === 'results' ? view.results.at(-1)?.question : undefined);
      packet.view = attachFeedbackContext(request, view, {
        area: view.mode === 'ranked' ? 'ranked' : view.enhanced ? 'enhanced' : 'multiplayer',
        matchId: view.id, round: view.round || undefined, questionId: question?.id,
      });
    }
    function reportFallback(reason: 'credentials_unavailable' | 'subscription_failed') {
      // Reports are accepted only after a successful room operation and bounded
      // per actor across instances. Monitoring stays off the gameplay path.
      const key = 'realtime-fallback:' + actor;
      if (!limit('mp:' + key, 1, 60_000)) return;
      after(async () => {
        if (await gate(key, 1, 60).catch(() => false)) operationLog({ event: 'realtime_fallback', reason });
      });
    }
    if (packet.view && cmd.action === 'sync' && cmd.realtimeFallback) reportFallback('subscription_failed');
    if (packet.view && (entry || (cmd.action === 'sync' && cmd.connect))) {
      const session = (await auth.getSession().catch(() => null))?.data.session;
      if (session?.access_token && session.expires_at) {
        return json({
          ...packet,
          realtime: {
            url: setup.url,
            key: setup.publicKey,
            token: session.access_token,
            expires: session.expires_at,
          },
        });
      }
      reportFallback('credentials_unavailable');
    }
    return json(packet);
  } catch (error) {
    if (error instanceof SyntaxError || error instanceof RangeError)
      return problem('Invalid multiplayer request.', 400);
    return problem('The multiplayer service is temporarily unavailable. Try again shortly.', 503);
  }
}

export async function GET(request: Request) {
  if (!config()) return problem('Private rooms are offline.', 503);
  if (!sameOrigin(request, false)) return problem('Request origin could not be verified.', 403);
  try {
    const db = await authClient(request);
    const { data } = await db.auth.getClaims();
    if (!data?.claims.sub || data.claims.is_anonymous)
      return problem('Sign in to see private multiplayer statistics.', 401);
    return json(await multiplayerData(db, data.claims.sub));
  } catch {
    return problem('Multiplayer statistics are temporarily unavailable.', 503);
  }
}
