import { NextResponse, type NextRequest } from 'next/server';
import { z } from 'zod';
import { betaOptions } from '@/lib/beta/config';
import { betaCookieDigest, betaDigest, betaRequestOrigin, betaSetup, betaToken, invitationCodePattern } from '@/lib/beta/session';
import { problem, readJson, requestIp, sameOrigin } from '@/lib/server/http';
import { rateGate } from '@/lib/server/operations';
import { database } from '@/lib/server/supabase';

const input = z.strictObject({ code: z.string().trim().regex(invitationCodePattern), requestId: z.uuid() });

export async function POST(request: NextRequest) {
  const options = betaOptions(process.env, betaRequestOrigin(request));
  if (options && !options.required) return problem('Invitation access is not in use.', 404);
  const setup = options && betaSetup(request);
  if (!setup) return problem('Invitation access is temporarily unavailable.', 503);
  if (!sameOrigin(request)) return problem('Request origin could not be verified.', 403);
  try {
    const command = input.safeParse(await readJson(request, 256));
    if (!command.success) return problem('Enter a valid invitation code.', 400);
    const ip = requestIp(request);
    const digest = betaDigest(command.data.code);
    const db = database(true);
    const allowed = await rateGate(db, setup.secret, 'beta:redeem', [
      { key: 'all', max: 120, seconds: 60 },
      { key: 'code:' + digest, max: 10, seconds: 900 },
      ...(ip ? [{ key: 'ip:' + ip, max: 12, seconds: 60 }] : []),
    ]);
    if (!allowed) return problem('Too many invitation attempts. Try again later.', 429);

    const token = betaToken(setup.secret, setup.origin, digest, command.data.requestId);
    const { data, error } = await db.rpc('beta_redeem', {
      p_code: digest, p_session: betaDigest(token), p_origin: setup.origin,
      p_previous: betaCookieDigest(request, setup.name),
    });
    if (error) throw new Error('Invitation storage is unavailable.');
    if (data === null) return problem('This invitation could not be redeemed. Ask the beta organizer for a new code.', 403);
    const expires = new Date(data);
    if (!Number.isFinite(expires.getTime())) throw new Error('Invalid invitation expiration.');
    const response = NextResponse.json({ admitted: true }, { headers: { 'Cache-Control': 'private, no-store' } });
    response.cookies.set(setup.name, token, {
      httpOnly: true, secure: setup.secure, sameSite: 'lax', path: '/', expires,
    });
    return response;
  } catch (error) {
    if (error instanceof SyntaxError || error instanceof RangeError) return problem('Enter a valid invitation code.', 400);
    return problem('Invitation access is temporarily unavailable.', 503);
  }
}
