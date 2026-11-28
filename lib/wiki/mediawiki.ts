import { createHash } from 'node:crypto';
import { z } from 'zod';

export const fandomOrigin = 'https://bee-swarm-simulator.fandom.com';
export const importerAgent = 'BuzzillionWikiImporter';
const transientCodes = new Set(['maxlag', 'ratelimited', 'readonly']);
const wait = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));

export function robotsPolicy(text: string, agent = importerAgent) {
  type Group = { agents: string[]; rules: { allow: boolean; path: string }[]; delay: number };
  const groups: Group[] = [];
  let group: Group | undefined;
  let rulesStarted = false;
  for (const line of text.split(/\r?\n/)) {
    const parts = line.replace(/#.*/, '').match(/^\s*([a-z-]+)\s*:\s*(.*?)\s*$/i);
    if (!parts) continue;
    const [, property, value] = parts;
    switch (property.toLowerCase()) {
      case 'user-agent':
        if (!value) break;
        if (!group || rulesStarted) {
          group = { agents: [], rules: [], delay: 0 };
          groups.push(group);
          rulesStarted = false;
        }
        group.agents.push(value.toLowerCase());
        break;
      case 'allow':
      case 'disallow':
        rulesStarted = true;
        if (value.startsWith('/')) group?.rules.push({ allow: property.toLowerCase() === 'allow', path: value });
        break;
      case 'crawl-delay':
        rulesStarted = true;
        if (group && /^\d+(\.\d+)?$/.test(value)) group.delay = Number(value) * 1000;
        break;
    }
  }
  const specific = groups.filter(g => g.agents.includes(agent.toLowerCase()));
  const relevant = specific.length ? specific : groups.filter(g => g.agents.includes('*'));
  const rules = relevant.flatMap(g => g.rules).map(rule => {
    const anchored = rule.path.endsWith('$');
    const pattern = anchored ? rule.path.slice(0, -1) : rule.path;
    const escaped = pattern.split('*').map(fragment => fragment.replace(/[|\\{}()[\]^$+?.]/g, '\\$&')).join('.*');
    return { allow: rule.allow, test: new RegExp(`^${escaped}${anchored ? '$' : ''}`), size: pattern.replaceAll('*', '').length };
  }).sort((a, b) => b.size - a.size || Number(b.allow) - Number(a.allow));
  return {
    delay: Math.max(0, ...relevant.map(g => g.delay)),
    allows(path: string) { return rules.find(rule => rule.test.test(path))?.allow ?? true; },
  };
}

const cachedRevision = z.object({
  title: z.string(), revision: z.number().int().positive(), modifiedAt: z.iso.datetime(), checkedAt: z.iso.datetime(),
  contentHash: z.string().regex(/^[a-f0-9]{64}$/), status: z.literal('review'),
});
export const revisionCacheSchema = z.object({
  version: z.literal(1), entries: z.record(z.string(), cachedRevision),
});
export type RevisionCache = z.infer<typeof revisionCacheSchema>;
const revisionResponse = z.object({
  query: z.object({ pages: z.array(z.object({
    title: z.string(), missing: z.boolean().optional(),
    revisions: z.array(z.object({
      revid: z.number().int().positive(), timestamp: z.iso.datetime(),
      slots: z.object({ main: z.object({ content: z.string(), contentmodel: z.string().optional() }) }).optional(),
    })).optional(),
  })).min(1) }),
});

class PermanentWikiError extends Error {}

async function boundedText(response: Response, maxBytes: number) {
  if (!response.body) throw new PermanentWikiError('Wiki returned an empty body.');
  const body = response.body.getReader();
  const decoder = new TextDecoder();
  let result = '';
  let bytes = 0;
  while (true) {
    const chunk = await body.read();
    if (chunk.done) return result + decoder.decode();
    bytes += chunk.value.byteLength;
    if (bytes > maxBytes) {
      await body.cancel();
      throw new PermanentWikiError('Wiki response exceeds the configured size limit.');
    }
    result += decoder.decode(chunk.value, { stream: true });
  }
}

function retryDelay(value: string | null, now: number) {
  if (!value) return 0;
  if (/^\d+$/.test(value)) return Number(value) * 1000;
  return Math.max(0, Date.parse(value) - now) || 0;
}

export async function refreshRevisions(options: {
  titles: readonly string[]; cache: RevisionCache; contact: string; fetcher?: typeof fetch;
  sleep?: (ms: number) => Promise<void>; now?: () => number; force?: boolean; agent?: string;
}) {
  const { titles, cache, contact, fetcher = fetch, sleep = wait, now = Date.now, force = false, agent = importerAgent } = options;
  const entries: RevisionCache['entries'] = Object.assign(Object.create(null), cache.entries);
  const changed: string[] = [];
  const errors: Record<string, string> = Object.create(null);
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(contact)) throw new Error('Set BUZZILLION_WIKI_CONTACT to a valid contact email for online refresh.');
  let interval = 1_500;
  let lastRequest: number | undefined;
  const headers = { 'User-Agent': `${agent}/1.0 (${contact})`, Accept: 'application/json, text/plain' };

  async function request(url: URL, json: boolean): Promise<unknown> {
    for (let attempt = 0; attempt < 3; attempt++) {
      let delay = 1000 * 2 ** attempt;
      try {
        if (lastRequest !== undefined) {
          const gap = interval - (now() - lastRequest);
          if (gap > 0) await sleep(gap);
        }
        lastRequest = now();
        const response = await fetcher(url, { headers, redirect: 'error', signal: AbortSignal.timeout(12_000) });
        if (!response.ok) {
          await response.body?.cancel();
          if (response.status !== 429 && response.status !== 408 && response.status < 500) {
            throw new PermanentWikiError(`Wiki HTTP ${response.status}.`);
          }
          delay = Math.max(delay, retryDelay(response.headers.get('retry-after'), now()));
          throw new Error(`Wiki HTTP ${response.status}.`);
        }
        const text = await boundedText(response, json ? 2_000_000 : 500_000);
        if (!json) return text;
        let payload: { error?: { code?: string } };
        try { payload = JSON.parse(text); } catch { throw new PermanentWikiError('Wiki returned content other than valid JSON.'); }
        if (payload?.error) {
          const code = payload.error.code ?? 'unknown';
          if (!transientCodes.has(code)) throw new PermanentWikiError(`MediaWiki API error: ${code}.`);
          delay = Math.max(delay, retryDelay(response.headers.get('retry-after'), now()));
          throw new Error(`MediaWiki API deferment: ${code}.`);
        }
        return payload;
      } catch (error) {
        if (error instanceof PermanentWikiError) throw error;
        if (attempt === 2 || delay > 30_000) {
          throw new PermanentWikiError(error instanceof Error ? error.message : String(error));
        }
        await sleep(delay);
      }
    }
    throw new Error('Wiki retry attempts exhausted.');
  }

  const stale = [...new Set(titles)].sort().filter(title =>
    force || !entries[title] || now() - Date.parse(entries[title].checkedAt) >= 86_400_000);
  if (!stale.length) return { cache: { version: 1 as const, entries }, changed, errors };
  let policy: ReturnType<typeof robotsPolicy>;
  try {
    const robots = await request(new URL('/robots.txt', fandomOrigin), false);
    if (typeof robots !== 'string' || !/^\s*user-agent\s*:/im.test(robots)) throw new Error('Wiki robots.txt is unreadable.');
    policy = robotsPolicy(robots, agent);
    interval = Math.max(interval, policy.delay);
  } catch (error) {
    return { cache, changed, errors: { robots: error instanceof Error ? error.message : String(error) } };
  }
  async function query(params: Record<string, string>) {
    const url = new URL('/api.php', fandomOrigin);
    url.search = new URLSearchParams({ action: 'query', format: 'json', formatversion: '2', maxlag: '5', prop: 'revisions', ...params }).toString();
    if (!policy.allows(url.pathname + url.search)) throw new PermanentWikiError('Wiki robots.txt disallows the API query.');
    return revisionResponse.parse(await request(url, true)).query.pages;
  }

  // Metadata is batched. Only changed revisions incur a source-content request.
  for (let offset = 0; offset < stale.length; offset += 20) {
    const batch = stale.slice(offset, offset + 20);
    try {
      const pages = await query({ rvprop: 'ids|timestamp', rvlimit: '1', titles: batch.join('|') });
      const byTitle = new Map(pages.map(page => [page.title, page]));
      for (const title of batch) {
        try {
          const metadata = byTitle.get(title)?.revisions?.[0];
          if (!metadata) throw new Error('Page or revision is unavailable.');
          const checkedAt = new Date(now()).toISOString();
          const previous = entries[title];
          if (previous?.revision === metadata.revid) {
            entries[title] = { ...previous, checkedAt };
            continue;
          }
          const [page] = await query({ rvprop: 'ids|timestamp|content', rvslots: 'main', revids: String(metadata.revid) });
          const revision = page.revisions?.[0];
          if (!revision?.slots || revision.revid !== metadata.revid || page.title !== title) throw new Error('Revision content did not match metadata.');
          entries[title] = { title, revision: revision.revid, modifiedAt: revision.timestamp, checkedAt,
            contentHash: createHash('sha256').update(revision.slots.main.content).digest('hex'), status: 'review' };
          changed.push(title);
        } catch (error) {
          errors[title] = error instanceof Error ? error.message : String(error);
          if (error instanceof PermanentWikiError) return { cache: { version: 1 as const, entries }, changed, errors };
        }
      }
    } catch (error) {
      for (const title of batch) errors[title] = error instanceof Error ? error.message : String(error);
      if (error instanceof PermanentWikiError) break;
    }
  }
  return { cache: { version: 1 as const, entries }, changed, errors };
}
