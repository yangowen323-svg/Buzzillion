import 'server-only';
import { createCipheriv, createDecipheriv, createHmac, randomBytes } from 'node:crypto';
import type { NextRequest } from 'next/server';
import { z } from 'zod';
import { betaOptions } from '@/lib/beta/config';
import { feedbackAreas, type FeedbackContext } from '@/lib/beta/feedback';
import { betaCookieDigest, betaRequestOrigin, betaSetup } from '@/lib/beta/session';

const maxAgeMs = 2 * 60 * 60 * 1000;
const payload = z.strictObject({
  area: z.enum(Object.keys(feedbackAreas) as [keyof typeof feedbackAreas, ...(keyof typeof feedbackAreas)[]]),
  matchId: z.uuid(),
  round: z.number().int().min(1).max(15).optional(),
  questionId: z.string().min(1).max(120).regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/).optional(),
  questionVersion: z.number().int().min(1).max(1_000_000).optional(),
  issuedAt: z.number().int(),
});

function key(secret: string, digest: string) {
  return createHmac('sha256', secret).update('buzzillion:feedback-context:v1:' + digest).digest();
}

export function sealFeedbackContext(secret: string, digest: string, context: FeedbackContext, issuedAt = Date.now()) {
  const valid = payload.safeParse({ ...context, issuedAt });
  if (!valid.success) return undefined;
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key(secret, digest), iv);
  const encrypted = Buffer.concat([cipher.update(JSON.stringify(valid.data), 'utf8'), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), encrypted]).toString('base64url');
}

export function openFeedbackContext(secret: string, digest: string, token: string, now = Date.now()): FeedbackContext | null {
  if (token.length > 640 || !/^[A-Za-z0-9_-]+$/.test(token)) return null;
  try {
    const bytes = Buffer.from(token, 'base64url');
    if (bytes.length < 29 || bytes.toString('base64url') !== token) return null;
    const decipher = createDecipheriv('aes-256-gcm', key(secret, digest), bytes.subarray(0, 12));
    decipher.setAuthTag(bytes.subarray(12, 28));
    const { issuedAt, ...context } = payload.parse(JSON.parse(Buffer.concat([decipher.update(bytes.subarray(28)), decipher.final()]).toString('utf8')));
    return issuedAt <= now + 30_000 && now - issuedAt < maxAgeMs ? context : null;
  } catch {
    return null;
  }
}

export function attachFeedbackContext<T extends object>(request: Request, view: T, context: FeedbackContext): T & { feedbackContext?: string } {
  const options = betaOptions(process.env, betaRequestOrigin(request));
  if (!options?.required || !('cookies' in request)) return view;
  const setup = betaSetup(request);
  const digest = setup && betaCookieDigest(request as NextRequest, setup.name);
  if (!setup || !digest) return view;
  const feedbackContext = sealFeedbackContext(setup.secret, digest, context);
  return feedbackContext ? { ...view, feedbackContext } : view;
}
