import 'server-only';
import { createHash } from 'node:crypto';
import { isIP } from 'node:net';

export function json(data: object, status = 200) {
  return Response.json(data, { status, headers: { 'Cache-Control': 'private, no-store' } });
}
export function problem(error: string, status: number) { return json({ error }, status); }

export function appOrigin(request: Request) {
  return new URL(process.env.BUZZILLION_APP_ORIGIN || request.url).origin;
}
export function sameOrigin(request: Request, required = true) {
  const origin = request.headers.get('origin');
  return request.headers.get('sec-fetch-site') !== 'cross-site' && (origin ? origin === appOrigin(request) : !required);
}

export async function readJson(request: Request, limit = 2048): Promise<unknown> {
  const reader = request.body?.getReader();
  if (!reader || !request.headers.get('content-type')?.toLowerCase().startsWith('application/json')) {
    throw new SyntaxError('Expected JSON');
  }
  const decoder = new TextDecoder();
  let size = 0, body = '';
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > limit) {
      await reader.cancel().catch(() => {});
      throw new RangeError('Request is too large');
    }
    body += decoder.decode(value, { stream: true });
  }
  return JSON.parse(body + decoder.decode());
}

type Bucket = { hits: number; ends: number };
const buckets = new Map<string, Bucket>();
let nextCleanup = 0;
export function limit(key: string, max: number, durationMs: number, now = Date.now()) {
  if (now >= nextCleanup) {
    for (const [id, bucket] of buckets) if (bucket.ends <= now) buckets.delete(id);
    nextCleanup = now + 30_000;
  }
  const id = createHash('sha256').update(key).digest('hex');
  const bucket = buckets.get(id);
  if (!bucket || bucket.ends <= now) {
    if (buckets.size >= 20_000 && !bucket) return false;
    buckets.set(id, { hits: 1, ends: now + durationMs });
    return true;
  }
  if (bucket.hits >= max) return false;
  bucket.hits++;
  return true;
}

export function requestIp(request: Request) {
  const header = process.env.BUZZILLION_TRUSTED_IP_HEADER?.trim()
    || (process.env.VERCEL === '1' ? 'x-forwarded-for' : undefined);
  if (!header || !/^[a-z0-9-]+$/i.test(header)) return null;
  const value = request.headers.get(header)?.trim();
  if (!value) return null;
  const family = isIP(value);
  if (family === 4) return value;
  if (family === 6 && !value.includes('%')) return new URL('http://[' + value + ']').hostname.slice(1, -1);
  return null;
}
