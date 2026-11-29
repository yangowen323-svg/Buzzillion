import { randomUUID } from 'node:crypto';
import { beforeEach, afterEach, expect, it, vi } from 'vitest';

const source = vi.hoisted(() => ({ user: null as string | null, admin: false, rpc: vi.fn() }));
vi.mock('server-only', () => ({}));
vi.mock('../lib/server/supabase', () => ({
  config: () => ({ secretKey: 'review-api-test' }),
  currentUser: async () => source.user ? { id: source.user, is_anonymous: false } : null,
  database: () => ({
    rpc: source.rpc,
    from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({
      data: source.admin ? { user_id: source.user } : null, error: null,
    }) }) }) }),
  }),
}));
vi.mock('../lib/server/wiki-bank', () => ({ loadBank: async () => ({ source: 'wiki', questions: [{
  id: 'editorial-fixture', version: 1, prompt: 'Name a verified fixture answer.', category: 'Bees', difficulty: 'Beginner',
  answers: [{ label: 'Accepted fixture answer', aliases: [], weight: 10 }, { label: 'Second fixture answer', aliases: [], weight: 90 }],
  source: { url: 'https://example.test/source', verifiedOn: '2026-11-29' }, rarity: 'provisional',
  quality: { rankedEligible: false, dailyEligible: true },
}] }) }));

import { GET as questions, POST as review } from '../app/api/admin/questions/route';
import { GET as feedback } from '../app/api/admin/feedback/route';

const origin = 'https://beta.example.test';
const admin = randomUUID();
beforeEach(() => {
  source.user = null;
  source.admin = false;
  source.rpc.mockReset();
  vi.stubEnv('BUZZILLION_APP_ORIGIN', origin);
  vi.stubEnv('BUZZILLION_QUESTION_REVIEWERS', '2');
});
afterEach(() => vi.unstubAllEnvs());

it('denies both admin queues to signed-out visitors and ordinary players', async () => {
  for (const [route, handler] of [['questions', questions], ['feedback', feedback]] as const) {
    const request = new Request(`${origin}/api/admin/${route}`);
    source.user = null;
    expect((await handler(request)).status).toBe(401);
    source.user = randomUUID();
    expect((await handler(request)).status).toBe(403);
  }
  expect(source.rpc).not.toHaveBeenCalled();
});

it('returns answer details on deliberate authorized lookup while keeping lists free of answer keys', async () => {
  source.user = admin;
  source.admin = true;
  source.rpc.mockResolvedValue({ data: [], error: null });
  const list = await questions(new Request(`${origin}/api/admin/questions?q=editorial-fixture`));
  expect(list.headers.get('Cache-Control')).toContain('no-store');
  expect(await list.json()).toMatchObject({ rows: [{ id: 'editorial-fixture', state: 'published', releaseApproved: true, rankedEligible: false }] });
  const detail = await questions(new Request(`${origin}/api/admin/questions?id=editorial-fixture&version=1`));
  const data = await detail.json();
  expect(data.card.answers[0].label).toBe('Accepted fixture answer');
  expect(data.entry).not.toHaveProperty('answers');
});

it('derives the revision checksum and eligibility from the validated server bank', async () => {
  source.user = admin;
  source.admin = true;
  const body = { action: 'track', id: 'editorial-fixture', version: 1, asDraft: false };
  const request = (input: object) => new Request(`${origin}/api/admin/questions`, {
    method: 'POST', headers: { Origin: origin, 'Content-Type': 'application/json' }, body: JSON.stringify(input),
  });
  source.rpc.mockResolvedValueOnce({ data: true, error: null });
  expect((await review(request({ ...body, checksum: 'f'.repeat(64) }))).status).toBe(400);
  expect(source.rpc).toHaveBeenCalledTimes(1);

  source.rpc.mockResolvedValueOnce({ data: true, error: null }).mockResolvedValueOnce({ data: [], error: null })
    .mockResolvedValueOnce({ data: { state: 'published' }, error: null });
  expect((await review(request(body))).status).toBe(200);
  expect(source.rpc).toHaveBeenLastCalledWith('question_review_admin', { p_actor: admin, p_action: 'track', p_data: {
    id: 'editorial-fixture', version: 1, checksum: expect.stringMatching(/^[0-9a-f]{64}$/),
    approvedBaseline: true, rankedEligible: false, dailyEligible: true,
  } });
});
