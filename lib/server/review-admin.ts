import 'server-only';
import { appOrigin, sameOrigin } from './http';
import { minute, rateGate } from './operations';
import { isSeasonAdmin } from './seasons';
import { config, currentUser, database } from './supabase';

export class ReviewError extends Error {
  constructor(readonly status: number, message: string) { super(message); }
}

export async function reviewAdmin(request: Request, write = false) {
  if (!sameOrigin(request, write)) throw new ReviewError(403, 'Request origin could not be verified.');
  const setup = config();
  if (!setup) throw new ReviewError(503, 'Review tools are temporarily unavailable.');
  const user = await currentUser(request);
  if (!user || user.is_anonymous) throw new ReviewError(401, 'Sign in to continue.');
  const db = database(true);
  if (!await isSeasonAdmin(db, user.id)) throw new ReviewError(403, 'Administrator access is required.');
  if (write && !await rateGate(db, setup.secretKey, 'review-admin', [minute('actor:' + user.id, 25)])) {
    throw new ReviewError(429, 'Too many review changes. Try again in a minute.');
  }
  return { db, id: user.id };
}

export async function canViewReview(path: string) {
  try {
    if (!config()) return false;
    const origin = appOrigin(new Request('http://localhost'));
    await reviewAdmin(new Request(new URL(path, origin)));
    return true;
  } catch { return false; }
}

export async function reviewRpc<T>(admin: Awaited<ReturnType<typeof reviewAdmin>>,
  rpc: 'question_review_admin' | 'beta_review_feedback', action: string, args: object = {}) {
  const { data, error } = await admin.db.rpc(rpc, { p_actor: admin.id, p_action: action, p_data: args });
  if (error?.code === '42501') throw new ReviewError(403, 'Administrator access is required.');
  if (error?.code === '22023' || error?.code === '22P02') throw new ReviewError(400, 'Check the review details and try again.');
  if (data?.error === 'conflict') throw new ReviewError(409, 'The review state changed or requires a different administrator. Refresh and try again.');
  if (error || data == null) throw new Error('Review storage is unavailable.');
  return data as T;
}
