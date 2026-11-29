import { randomUUID } from 'node:crypto';
import { NextRequest } from 'next/server';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({ rpc: vi.fn(), configured: true }));
vi.mock('server-only', () => ({}));
vi.mock('../lib/server/supabase', () => ({
  config: () => state.configured ? { secretKey: 'server-only-fixture' } : null,
  database: () => ({ rpc: state.rpc }),
}));

import { betaOptions } from '../lib/beta/config';
import { safeBetaReturn } from '../lib/beta/paths';
import { betaDigest } from '../lib/beta/session';
import { attachFeedbackContext, openFeedbackContext } from '../lib/server/feedback-context';
import { POST as redeem } from '../app/api/beta/redeem/route';
import { POST as feedback } from '../app/api/beta/feedback/route';
import { proxy } from '../proxy';

const origin = 'https://beta.example.test';
const token = 'b'.repeat(43);
const code = 'c'.repeat(43);
const secureCookie = '__Host-buzz-beta=' + token;

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv('VERCEL', '1');
  vi.stubEnv('BUZZILLION_BETA_ACCESS', '');
  vi.stubEnv('BUZZILLION_APP_ORIGIN', origin);
  vi.stubEnv('BUZZILLION_REGISTRATION_OPEN', '');
  vi.stubEnv('BUZZILLION_MAINTENANCE_MODE', '');
  vi.stubEnv('BUZZILLION_DISABLED_FEATURES', '');
  state.configured = true;
});
afterEach(() => vi.unstubAllEnvs());

function post(path: string, json: object, cookie?: string, source = origin) {
  const headers = new Headers({ Origin: source, 'Content-Type': 'application/json' });
  if (cookie) headers.set('Cookie', cookie);
  return new NextRequest(origin + path, { method: 'POST', headers, body: JSON.stringify(json) });
}
function request(path: string, cookie?: string) {
  return new NextRequest(origin + path, cookie ? { headers: { Cookie: cookie } } : undefined);
}

it('defaults hosted traffic to beta and rejects unsafe or mistyped deployment settings', () => {
  expect(betaOptions({ NODE_ENV: 'test' })).toMatchObject({ required: false, registrationOpen: true });
  expect(betaOptions({ VERCEL: '1' })).toMatchObject({ required: true, registrationOpen: false });
  expect(betaOptions({ NODE_ENV: 'production' }, origin)).toMatchObject({ required: true, registrationOpen: false });
  expect(betaOptions({ VERCEL: '1', BUZZILLION_BETA_ACCESS: 'off' })).toBeNull();
  expect(betaOptions({ BUZZILLION_DISABLED_FEATURES: 'daliy' })).toBeNull();
  expect(betaOptions({ BUZZILLION_MAINTENANCE_MODE: 'no' })).toBeNull();
  for (const invalid of ['//other.test', '/%2Fother.test', '/auth/callback?code=private', '/auth/callback', '/api/classic', ['/']]) {
    expect(safeBetaReturn(invalid)).toBe('/');
  }
  expect(safeBetaReturn('/multiplayer')).toBe('/multiplayer');
});

it('gates routes and direct APIs, preserves CSP, and keeps only exact legal and health paths public', async () => {
  for (const path of ['/privacy', '/terms', '/community-guidelines', '/attribution', '/asset-licenses.txt', '/api/health']) {
    expect((await proxy(request(path))).headers.get('x-middleware-next')).toBe('1');
  }
  expect((await proxy(request('/privacy/other'))).headers.get('location')).toContain('/beta');
  const redirect = await proxy(request('/multiplayer?join=PRIVATE'));
  expect(redirect.status).toBe(307);
  expect(redirect.headers.get('location')).toBe(origin + '/beta?next=%2Fmultiplayer');
  expect(redirect.headers.get('cache-control')).toContain('no-store');
  expect(redirect.headers.get('content-security-policy')).toContain('nonce-');
  expect((await proxy(request('/auth/callback?token_hash=PRIVATE'))).headers.get('location')).toBe(origin + '/beta');
  expect((await proxy(post('/api/classic', {}, 'buzz-auth=some-account-session'))).status).toBe(403);
  expect(state.rpc).not.toHaveBeenCalled();

  state.rpc.mockResolvedValueOnce({ data: true, error: null });
  const admitted = await proxy(request('/profile', secureCookie));
  expect(admitted.headers.get('x-middleware-next')).toBe('1');
  expect(admitted.headers.get('x-middleware-request-x-nonce')).toBeTruthy();
  expect(state.rpc).toHaveBeenCalledWith('beta_session_valid', { p_session: betaDigest(token), p_origin: origin });

  state.rpc.mockResolvedValueOnce({ data: false, error: null });
  expect((await proxy(request('/profile', secureCookie))).headers.get('location')).toContain('/beta');
  state.rpc.mockResolvedValueOnce({ data: null, error: { message: 'fixture error' } });
  expect((await proxy(post('/api/classic', {}, secureCookie))).status).toBe(503);
});

it('uses the incoming host when Next rewrites a loopback URL, and ignores forwarded host claims', async () => {
  vi.stubEnv('VERCEL', '');
  vi.stubEnv('BUZZILLION_BETA_ACCESS', 'required');
  const loopback = 'http://127.0.0.1:3141';
  vi.stubEnv('BUZZILLION_APP_ORIGIN', loopback);
  const local = new NextRequest(loopback + '/profile', { headers: { Host: '127.0.0.1:3141' } });
  expect(local.nextUrl.hostname).toBe('localhost');
  expect((await proxy(local)).headers.get('location')).toBe(loopback + '/beta?next=%2Fprofile');
  const other = new NextRequest(loopback + '/api/classic', {
    headers: { Host: 'other.example.test', 'X-Forwarded-Host': '127.0.0.1:3141' },
  });
  expect((await proxy(other)).status).toBe(503);
});

it('applies maintenance and feature switches to the server and keeps admitted feedback reachable', async () => {
  vi.stubEnv('BUZZILLION_MAINTENANCE_MODE', 'true');
  const paused = await proxy(post('/api/classic', {}, secureCookie));
  expect(paused.status).toBe(503);
  expect(paused.headers.get('retry-after')).toBeTruthy();
  expect((await proxy(request('/daily'))).headers.get('x-middleware-rewrite')).toBe(origin + '/maintenance');
  expect((await proxy(request('/feedback'))).headers.get('location')).toContain('/beta');
  state.rpc.mockResolvedValue({ data: true, error: null });
  expect((await proxy(request('/feedback', secureCookie))).headers.get('x-middleware-next')).toBe('1');
  vi.stubEnv('BUZZILLION_MAINTENANCE_MODE', 'false');
  vi.stubEnv('BUZZILLION_DISABLED_FEATURES', 'multiplayer,daily');
  for (const path of ['/api/daily', '/api/enhanced', '/api/multiplayer', '/api/matchmaking']) {
    expect(await (await proxy(post(path, {}, secureCookie))).json()).toMatchObject({ code: 'feature_disabled' });
  }
  expect((await proxy(request('/api/season', secureCookie))).headers.get('x-middleware-next')).toBe('1');
});

it('redeems only same-origin requests and sends a host-scoped cookie while hashing secrets before storage', async () => {
  const data = { code, requestId: randomUUID() };
  expect((await redeem(post('/api/beta/redeem', data, undefined, 'https://other.example.test'))).status).toBe(403);
  expect(state.rpc).not.toHaveBeenCalled();
  const expires = new Date(Date.now() + 100_000).toISOString();
  state.rpc.mockResolvedValueOnce({ data: true, error: null }).mockResolvedValueOnce({ data: expires, error: null });
  const success = await redeem(post('/api/beta/redeem', data, secureCookie));
  expect(await success.json()).toEqual({ admitted: true });
  const cookie = success.headers.get('set-cookie')!;
  expect(cookie).toMatch(/^__Host-buzz-beta=[\w-]{43};/);
  expect(cookie).toContain('Path=/');
  expect(cookie).toContain('Secure');
  expect(cookie).toContain('HttpOnly');
  expect(cookie).toMatch(/SameSite=lax/i);
  expect(cookie).not.toMatch(/domain=/i);
  expect(state.rpc).toHaveBeenNthCalledWith(2, 'beta_redeem', {
    p_code: betaDigest(code), p_session: expect.stringMatching(/^[0-9a-f]{64}$/),
    p_origin: origin, p_previous: betaDigest(token),
  });
  expect(JSON.stringify(state.rpc.mock.calls)).not.toContain(code);

  state.rpc.mockResolvedValueOnce({ data: false, error: null });
  expect((await redeem(post('/api/beta/redeem', data))).status).toBe(429);
});

it('requires a beta session for durable feedback independently of player authentication', async () => {
  const body = { requestId: randomUUID(), kind: 'bug', area: 'daily', message: 'The action stopped responding.' };
  expect((await feedback(post('/api/beta/feedback', body, 'buzz-auth=player'))).status).toBe(403);
  expect((await feedback(post('/api/beta/feedback', { ...body, email: 'unknown@example.test' }, secureCookie))).status).toBe(400);
  expect(state.rpc).not.toHaveBeenCalled();
  state.rpc.mockResolvedValueOnce({ data: true, error: null }).mockResolvedValueOnce({ data: true, error: null });
  expect(await (await feedback(post('/api/beta/feedback', body, secureCookie))).json()).toEqual({ submitted: true });
  expect(state.rpc).toHaveBeenNthCalledWith(2, 'beta_file_feedback', {
    p_session: betaDigest(token), p_origin: origin, p_request: body.requestId,
    p_kind: body.kind, p_area: body.area, p_message: body.message,
  });
});

it('ships only an opaque, time-limited gameplay reference and stores its server-derived context', async () => {
  const context = { area: 'classic' as const, matchId: randomUUID(), round: 2, questionId: 'review-fixture', questionVersion: 3 };
  const view = { score: 12 };
  expect(attachFeedbackContext(request('/api/classic'), view, context)).toBe(view);
  const envelope = attachFeedbackContext(request('/api/classic', secureCookie), view, context);
  const tokenValue = envelope.feedbackContext!;
  expect(typeof tokenValue).toBe('string');
  expect(JSON.stringify(envelope)).not.toContain(context.questionId);
  expect(openFeedbackContext('server-only-fixture', betaDigest(token), tokenValue, Date.now() + 7_201_000)).toBeNull();

  const body = { requestId: randomUUID(), kind: 'missing_answer', area: 'other', message: 'This answer should be included.', context: tokenValue };
  expect((await feedback(post('/api/beta/feedback', { ...body, questionId: context.questionId }, secureCookie))).status).toBe(400);
  const unrelatedSession = '__Host-buzz-beta=' + 'd'.repeat(43);
  expect((await feedback(post('/api/beta/feedback', body, unrelatedSession))).status).toBe(400);
  expect(state.rpc).not.toHaveBeenCalled();
  state.rpc.mockResolvedValue({ data: true, error: null });
  expect(await (await feedback(post('/api/beta/feedback', body, secureCookie))).json()).toEqual({ submitted: true });
  expect(state.rpc).toHaveBeenNthCalledWith(2, 'beta_file_feedback_v2', {
    p_request: body.requestId, p_session: betaDigest(token), p_origin: origin,
    p_area: context.area, p_kind: body.kind, p_message: body.message, p_context: context,
  });
});
