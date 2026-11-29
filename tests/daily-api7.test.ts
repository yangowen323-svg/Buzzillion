import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const fixture = vi.hoisted(() => ({
  rpc: vi.fn(),
  bank: vi.fn(),
  current: vi.fn(),
  guest: undefined as string | undefined,
}));
vi.mock('server-only', () => ({}));
vi.mock('next/headers', () => ({
  cookies: async () => ({
    get: () => fixture.guest ? { value: fixture.guest } : undefined,
    set: (_: string, value: string) => { fixture.guest = value; },
  }),
}));
vi.mock('../lib/server/supabase', () => ({
  config: () => ({ secretKey: 'service-role-key' }),
  currentUser: fixture.current,
  database: () => ({ rpc: fixture.rpc }),
}));
vi.mock('../lib/server/wiki-bank', () => ({ loadBank: fixture.bank }));

import { GET, POST } from '../app/api/daily/route';
import { validateDailyChallenge } from '../lib/server/daily';
import { seedQuestions } from '../lib/server/questions';

const endpoint = 'http://localhost:3000/api/daily';
const day = '2026-11-29';
const request = (data: object, origin = 'http://localhost:3000') => new Request(endpoint, {
  method: 'POST', headers: { Origin: origin, 'Content-Type': 'application/json' }, body: JSON.stringify(data),
});
const reply = (data: unknown) => ({ data, error: null });

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv('BUZZILLION_APP_ORIGIN', 'http://localhost:3000');
  vi.stubEnv('DAILY_CHALLENGE_SEED', 'fixture-key-of-at-least-32-characters');
  fixture.current.mockResolvedValue(null);
  fixture.guest = undefined;
});
afterEach(() => vi.unstubAllEnvs());

it('keeps a pinned deck usable when the Wiki bank is stale and explains a missing fresh daily deck', async () => {
  fixture.bank.mockResolvedValue({ source: 'seed', questions: seedQuestions });
  fixture.rpc.mockResolvedValueOnce(reply(day)).mockResolvedValueOnce(reply(false));
  const unavailable = await GET(new Request(endpoint));
  expect(unavailable.status).toBe(503);
  expect((await unavailable.json()).error).toContain('current reviewed Wiki question bank');
  expect(fixture.rpc).not.toHaveBeenCalledWith('daily_challenge_install', expect.any(Object));

  fixture.bank.mockClear();
  fixture.rpc.mockResolvedValueOnce(reply(day)).mockResolvedValueOnce(reply(true))
    .mockResolvedValueOnce(reply({ day, official: null, practice: null, leaderboard: [] }));
  const pinned = await GET(new Request(endpoint));
  expect(pinned.status).toBe(200);
  expect(pinned.headers.get('cache-control')).toBe('private, no-store');
  expect((await pinned.json()).day).toBe(day);
  expect(fixture.bank).not.toHaveBeenCalled();
});

it('keeps validation free of question IDs and never installs a deck during validation', async () => {
  fixture.rpc.mockResolvedValueOnce(reply(day)).mockResolvedValueOnce(reply(true))
    .mockResolvedValueOnce(reply(['a', 'b', 'c', 'd', 'e', 'f', 'g']));
  expect(await validateDailyChallenge()).toEqual({ status: 'valid', source: 'wiki', rounds: 7, stored: true });
  expect(fixture.rpc).not.toHaveBeenCalledWith('daily_challenge_install', expect.any(Object));
});

it('checks origin and requires a verified account before making an official gameplay write', async () => {
  const start = { action: 'official', day, requestId: randomUUID() };
  expect((await POST(request(start, 'https://elsewhere.test'))).status).toBe(403);
  fixture.current.mockResolvedValue({ id: randomUUID(), is_anonymous: true });
  expect((await POST(request(start))).status).toBe(401);
  expect(fixture.rpc).not.toHaveBeenCalled();
  vi.stubEnv('DAILY_CHALLENGE_SEED', '');
  expect((await GET(new Request(endpoint))).status).toBe(503);
  expect(fixture.rpc).not.toHaveBeenCalled();
});
