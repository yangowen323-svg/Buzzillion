import { describe, it, expect, vi } from 'vitest';
import { refreshRevisions, robotsPolicy, type RevisionCache } from '../lib/wiki/mediawiki';

const blank: RevisionCache = { version: 1, entries: {} };
const timestamp = '2026-11-28T00:00:00Z';
const rules = 'User-agent: *\nDisallow: /\nAllow: /api.php?action=\nCrawl-delay: 2';
const respond = (value: unknown) => Response.json({ query: { pages: [value] } });
const metadata = { title: 'Fields', revisions: [{ revid: 42, timestamp }] };
const content = { title: 'Fields', revisions: [{ revid: 42, timestamp, slots: { main: { content: '{{fields}}' } } }] };

function setup(fetcher: typeof fetch, cache = blank, force = false) {
  let clock = Date.parse(timestamp);
  const sleep = vi.fn(async (ms: number) => { clock += ms; });
  const refresh = refreshRevisions({ titles: ['Fields'], contact: 'developer@example.org', cache, fetcher, sleep, now: () => clock, force });
  return { refresh, sleep };
}

describe('MediaWiki ingestion', () => {
  it('implements specific groups, longest rule and crawl delay', () => {
    const policy = robotsPolicy(rules + '\nUser-agent: ExampleBot\nDisallow: /api.php\nAllow: /api.php?action=help$');
    expect(policy.delay).toBe(2000);
    expect(policy.allows('/api.php?action=query')).toBe(true);
    expect(policy.allows('/wiki/Fields')).toBe(false);
    const specific = robotsPolicy(rules + '\nUser-agent: ExampleBot\nDisallow: /api.php\nAllow: /api.php?action=help$', 'ExampleBot');
    expect(specific.allows('/api.php?action=query')).toBe(false);
    expect(specific.allows('/api.php?action=help')).toBe(true);
    expect(specific.allows('/api.php?action=help&format=json')).toBe(false);
  });

  it('stages changed revision hashes, reuses fresh cache, then checks only metadata', async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValueOnce(new Response(rules)).mockResolvedValueOnce(respond(metadata)).mockResolvedValueOnce(respond(content));
    const { refresh, sleep } = setup(fetcher);
    const first = await refresh;
    expect(first.changed).toEqual(['Fields']);
    expect(first.cache.entries.Fields).toMatchObject({ revision: 42, status: 'review', contentHash: expect.stringMatching(/^[a-f0-9]{64}$/) });
    expect(sleep).toHaveBeenCalledWith(2000);
    expect(new URL(String(fetcher.mock.calls[1][0])).searchParams.get('maxlag')).toBe('5');
    expect(new URL(String(fetcher.mock.calls[2][0])).searchParams.get('revids')).toBe('42');
    const fresh = vi.fn<typeof fetch>();
    expect((await setup(fresh, first.cache).refresh).changed).toEqual([]);
    expect(fresh).not.toHaveBeenCalled();
    const stale = vi.fn<typeof fetch>().mockResolvedValueOnce(new Response(rules)).mockResolvedValueOnce(respond(metadata));
    expect((await setup(stale, first.cache, true).refresh).changed).toEqual([]);
    expect(stale).toHaveBeenCalledTimes(2);
  });

  it('honors retry-after and fails closed when access is blocked', async () => {
    const retry = vi.fn<typeof fetch>().mockResolvedValueOnce(new Response(rules))
      .mockResolvedValueOnce(new Response(null, { status: 429, headers: { 'Retry-After': '4' } }))
      .mockResolvedValueOnce(respond(metadata)).mockResolvedValueOnce(respond(content));
    const { refresh, sleep } = setup(retry);
    expect((await refresh).changed).toEqual(['Fields']);
    expect(sleep).toHaveBeenCalledWith(4000);
    const denied = vi.fn<typeof fetch>().mockResolvedValueOnce(new Response('User-agent: *\nDisallow: /'));
    const blocked = await setup(denied).refresh;
    expect(blocked.cache).toEqual(blank);
    expect(blocked.errors.Fields).toMatch(/robots.txt disallows/);
    expect(denied).toHaveBeenCalledTimes(1);
  });
});

it('stops the refresh on a long retry-after during a changed revision fetch', async () => {
  const second = { title: 'Items', revisions: [{ revid: 43, timestamp }] };
  const fetcher = vi.fn<typeof fetch>()
    .mockResolvedValueOnce(new Response(rules))
    .mockResolvedValueOnce(Response.json({ query: { pages: [metadata, second] } }))
    .mockResolvedValueOnce(new Response(null, { status: 429, headers: { 'Retry-After': '120' } }));
  const result = await refreshRevisions({
    titles: ['Fields', 'Items'], cache: blank, contact: 'developer@example.org', fetcher,
    sleep: async () => {}, now: () => Date.parse(timestamp),
  });
  expect(result.errors.Fields).toMatch(/429/);
  expect(result.cache).toEqual(blank);
  expect(fetcher).toHaveBeenCalledTimes(3);
});
