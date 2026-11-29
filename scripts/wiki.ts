import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import { parseArgs } from 'node:util';
import { performance } from 'node:perf_hooks';
import { categories, generatedDifficulty } from '../lib/game/schema';
import { generateQuestions, validateSnapshot } from '../lib/wiki/generate';
import { generateExpansion, validateRelease } from '../lib/wiki/expansion';
import { curatedKnowledge } from '../lib/wiki/normalize';
import { fandomOrigin, refreshRevisions, revisionCacheSchema } from '../lib/wiki/mediawiki';

const wikiDir = resolve('data/wiki');
const factsPath = resolve(wikiDir, 'reviewed-facts.json');
const snapshotPath = resolve(wikiDir, 'questions.v1.json');
const expansionPath = resolve(wikiDir, 'expansion-facts.json');
const expansionSnapshotPath = resolve(wikiDir, 'questions.v2.json');
const releasePath = resolve(wikiDir, 'release.v2.json');
const cachePath = resolve('.wiki-cache', 'fandom-revisions.v1.json');
const knowledgePath = resolve('.wiki-cache', 'knowledge.v1.json');
const read = async (file: string): Promise<unknown> => JSON.parse(await readFile(file, 'utf8'));

async function write(file: string, data: unknown, compact = false) {
  const temporary = `${file}.${randomUUID()}.tmp`;
  await mkdir(dirname(file), { recursive: true });
  await writeFile(temporary, `${JSON.stringify(data, null, compact ? undefined : 2)}\n`, 'utf8');
  await rename(temporary, file);
}

function counts(values: readonly string[]) {
  const result: Record<string, number> = Object.create(null);
  for (const value of values) result[value] = (result[value] ?? 0) + 1;
  return result;
}

async function main() {
  const [command, ...args] = process.argv.slice(2);
  const { values } = parseArgs({ args, options: {
    from: { type: 'string' }, out: { type: 'string' }, 'as-of': { type: 'string' },
    online: { type: 'boolean' }, force: { type: 'boolean' }, expansion: { type: 'boolean' },
  } });
  const raw = await read(values.from ? resolve(values.from) : factsPath);
  const input = values['as-of'] && raw && typeof raw === 'object' ? { ...raw, asOf: values['as-of'] } : raw;
  const knowledge = curatedKnowledge(input);
  if (values.expansion) {
    const legacy = validateSnapshot(await read(snapshotPath), knowledge);
    const snapshot = generateExpansion(await read(expansionPath), knowledge, legacy);
    const output = values.out ? resolve(values.out) : expansionSnapshotPath;
    if (command === 'generate' || command === 'export') {
      await write(output, snapshot, true);
      console.log(`Staged ${snapshot.questions.length} questions for explicit release review in ${output}.`);
      return;
    }
    if (command === 'validate') {
      const checked = validateRelease(await read(output), await read(releasePath));
      if (JSON.stringify(checked) !== JSON.stringify(snapshot)) throw new Error('Expansion snapshot diverges from the reviewed input and templates.');
      console.log(`Validated the approved release of ${checked.questions.length} questions.`);
      return;
    }
    if (command === 'stats') {
      console.log(JSON.stringify({
        legacy: legacy.questions.length, validated: snapshot.questions.length,
        rejected: counts(snapshot.rejected.map(entry => entry.reason)),
        categories: counts(snapshot.questions.map(question => question.category)),
        difficulty: counts(snapshot.questions.map(question => question.difficulty)),
        rankedEligible: snapshot.questions.filter(question => question.quality.rankedEligible).length,
        dailyEligible: snapshot.questions.filter(question => question.quality.dailyEligible).length,
      }, null, 2));
      return;
    }
    throw new Error('Expected one of: generate, validate, stats, export with --expansion.');
  }
  if (command === 'import') {
    await write(values.out ? resolve(values.out) : knowledgePath, knowledge);
    console.log(`Imported ${knowledge.entities.length} entities from ${Object.keys(knowledge.sources).length} sources.`);
    return;
  }
  if (command === 'refresh') {
    if (!values.online) {
      await write(knowledgePath, knowledge);
      console.log(`Refreshed the offline cache with ${knowledge.entities.length} reviewed entities.`);
      return;
    }
    const output = values.out ? resolve(values.out) : cachePath;
    const existing = await read(output).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== 'ENOENT') throw error;
      return { version: 1, entries: {} };
    });
    const cache = revisionCacheSchema.parse(existing);
    const titles = Object.values(knowledge.sources).flatMap(source => {
      const url = new URL(source.url);
      return url.origin === fandomOrigin && url.pathname.startsWith('/wiki/')
        ? [decodeURIComponent(url.pathname.slice(6)).replaceAll('_', ' ')] : [];
    });
    const result = await refreshRevisions({ titles, cache, contact: process.env.BUZZILLION_WIKI_CONTACT ?? '', force: values.force });
    await write(output, result.cache);
    console.log(JSON.stringify({ staged: Object.keys(result.cache.entries).length, changed: result.changed, errors: result.errors }, null, 2));
    if (Object.keys(result.errors).length) process.exitCode = 1;
    return;
  }
  if (command === 'validate') {
    const snapshot = validateSnapshot(await read(values.out ? resolve(values.out) : snapshotPath), knowledge);
    console.log(`Validated ${snapshot.questions.length} questions (snapshot v${snapshot.version}).`);
    return;
  }
  if (command === 'generate' || command === 'export' || command === 'stats') {
    const start = performance.now();
    const snapshot = generateQuestions(knowledge);
    const generationMs = +(performance.now() - start).toFixed(2);
    if (command === 'stats') {
      const verificationStart = performance.now();
      if (snapshot.questions.length >= 7) validateSnapshot(snapshot, knowledge);
      const validationMs = +(performance.now() - verificationStart).toFixed(2);
      console.log(JSON.stringify({
        entities: knowledge.entities.length, kinds: counts(knowledge.entities.map(entity => entity.kind)),
        verificationStatus: counts(knowledge.entities.map(entity => entity.status)), sources: Object.keys(knowledge.sources).length,
        candidates: snapshot.questions.length + snapshot.rejected.length, validated: snapshot.questions.length,
        rejected: counts(snapshot.rejected.map(entry => entry.reason)),
        categories: Object.fromEntries(categories.map(category => [category, snapshot.questions.filter(q => q.category === category).length])),
        difficulty: Object.fromEntries(generatedDifficulty.map(level => [level, snapshot.questions.filter(q => q.difficulty === level).length])),
        generationMs, validationMs, compactSnapshotBytes: Buffer.byteLength(JSON.stringify(snapshot)),
      }, null, 2));
      return;
    }
    const fallback = command === 'export' ? resolve(wikiDir, `questions.${snapshot.asOf}.v${snapshot.version}.json`) : snapshotPath;
    const output = values.out ? resolve(values.out) : fallback;
    validateSnapshot(snapshot, knowledge);
    await write(output, snapshot);
    console.log(`Wrote ${snapshot.questions.length} validated questions and ${snapshot.rejected.length} rejections to ${output}.`);
    return;
  }
  throw new Error('Expected one of: import, refresh, generate, validate, stats, export.');
}

main().catch(error => { console.error(error); process.exitCode = 1; });
