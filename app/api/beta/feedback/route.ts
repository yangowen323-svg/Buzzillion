import type { NextRequest } from 'next/server';
import { z } from 'zod';
import { betaOptions } from '@/lib/beta/config';
import { feedbackAreas, feedbackKinds } from '@/lib/beta/feedback';
import { betaCookieDigest, betaRequestOrigin, betaSetup } from '@/lib/beta/session';
import { json, problem, readJson, sameOrigin } from '@/lib/server/http';
import { rateGate } from '@/lib/server/operations';
import { openFeedbackContext } from '@/lib/server/feedback-context';
import { database } from '@/lib/server/supabase';

const input = z.strictObject({
  requestId: z.uuid(),
  kind: z.enum(Object.keys(feedbackKinds)),
  area: z.enum(Object.keys(feedbackAreas)),
  message: z.string().trim().min(10).max(1500),
  context: z.string().base64url().max(640).optional(),
});

export async function POST(request: NextRequest) {
  const beta = betaOptions(process.env, betaRequestOrigin(request));
  if (beta && !beta.required) return problem('Beta feedback is unavailable.', 404);
  const setup = beta && betaSetup(request);
  if (!setup) return problem('Beta feedback is temporarily unavailable.', 503);
  if (!sameOrigin(request)) return problem('Request origin could not be verified.', 403);
  const digest = betaCookieDigest(request, setup.name);
  if (!digest) return problem('A private beta invitation is required.', 403);
  try {
    const command = input.safeParse(await readJson(request, 6_500));
    if (!command.success) return problem('Provide a message between 10 and 1,500 characters.', 400);
    const { requestId, kind, area, message, context: token } = command.data;
    const context = token ? openFeedbackContext(setup.secret, digest, token) : null;
    if (token && !context) return problem('The gameplay reference expired. Remove it to send your feedback without the reference.', 400);

    const db = database(true);
    const allowed = await rateGate(db, setup.secret, 'beta:feedback', [
      { key: 'all', max: 120, seconds: 60 },
      { key: 'session:' + digest, max: 10, seconds: 3600 },
    ]);
    if (!allowed) return problem('Too many feedback submissions. Try again later.', 429);
    const legacy = !context && (kind === 'bug' || kind === 'feedback');
    const { data, error } = await db.rpc(legacy ? 'beta_file_feedback' : 'beta_file_feedback_v2', {
      p_session: digest, p_origin: setup.origin, p_request: requestId, p_kind: kind,
      p_area: context?.area ?? area, p_message: message, ...(!legacy && { p_context: context }),
    });
    if (error || typeof data !== 'boolean') throw new Error('Feedback storage is unavailable.');
    return data ? json({ submitted: true }) : problem('A private beta invitation is required.', 403);
  } catch (error) {
    if (error instanceof SyntaxError || error instanceof RangeError) return problem('Invalid feedback request.', 400);
    return problem('Beta feedback is temporarily unavailable.', 503);
  }
}
