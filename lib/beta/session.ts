import 'server-only';
import { createHash, createHmac } from 'node:crypto';
import type { NextRequest } from 'next/server';
import { config, database } from '@/lib/server/supabase';

const tokenPattern = /^[A-Za-z0-9_-]{43}$/;
export const invitationCodePattern = tokenPattern;

export function betaRequestOrigin(request: Request) {
  const { origin, protocol } = new URL(request.url);
  const host = request.headers.get('host');
  if (!host) return origin;
  try {
    // Next normalizes loopback URLs to localhost even when the browser used 127.0.0.1.
    // The incoming Host authority identifies the app origin. Ignore forwarded host headers.
    const observed = new URL(protocol + '//' + host);
    return observed.host === host.toLowerCase() ? observed.origin : 'invalid';
  } catch {
    return 'invalid';
  }
}

export function betaSetup(request: Request) {
  const db = config();
  const origin = process.env.BUZZILLION_APP_ORIGIN;
  if (!db || !origin || betaRequestOrigin(request) !== origin) return null;
  const secure = origin.startsWith('https://');
  return { origin, secret: db.secretKey, secure, name: secure ? '__Host-buzz-beta' : 'buzz-beta-local' };
}

export function betaDigest(token: string) {
  return createHash('sha256').update(token).digest('hex');
}

export function betaToken(secret: string, origin: string, digest: string, requestId: string) {
  // A retry returns the same server-derived token without storing its cleartext.
  return createHmac('sha256', secret).update(JSON.stringify(['beta-session', origin, digest, requestId])).digest('base64url');
}

export function betaCookieDigest(request: NextRequest, name: string) {
  const token = request.cookies.get(name)?.value;
  return token && tokenPattern.test(token) ? betaDigest(token) : null;
}

export async function betaAdmitted(digest: string, origin: string) {
  const { data, error } = await database(true).rpc('beta_session_valid', { p_session: digest, p_origin: origin });
  if (error || typeof data !== 'boolean') throw new Error('Beta session lookup is unavailable.');
  return data;
}
