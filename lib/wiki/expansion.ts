import { createHash } from 'node:crypto';
import { z } from 'zod';
import { difficultyBand, normalizeAnswer, questionSchema } from '../game/schema';
import { evidenceMaxAgeMs, snapshotSchema } from './generate';
import { expansionKnowledgeSchema, versionSensitivities, type ExpansionTemplate } from './expansion-knowledge';
import { type Knowledge, evidenceSchema } from './knowledge';
import { byId } from './normalize';

const checksum = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const digest = z.string().regex(/^[0-9a-f]{64}$/);
const rejection = z.enum(['incomplete-coverage', 'insufficient-variety', 'duplicate', 'near-duplicate',
  'ambiguous-answers', 'unverified-evidence', 'outdated']);
const answerProvenance = z.object({ answerId: z.string(), sources: z.array(evidenceSchema).min(1) });
const quality = z.object({
  versionSensitivity: z.enum(versionSensitivities),
  answerCount: z.number().int().min(2),
  answerDiversity: z.enum(['limited', 'varied', 'broad']),
  aliasCoverage: z.number().int().nonnegative(),
  sourceReliability: z.enum(['official', 'documented-reference', 'community-reference']),
  ambiguity: z.literal('checked'),
  rankedEligible: z.boolean(),
  dailyEligible: z.boolean(),
});
const expansionQuestion = questionSchema.safeExtend({
  version: z.number().int().positive(),
  answerIds: z.array(z.string()).min(2),
  provenance: z.array(evidenceSchema).min(1),
  answerProvenance: z.array(answerProvenance).min(2),
  quality,
}).superRefine((question, ctx) => {
  const evidence = new Set(question.provenance.map(checksum));
  if (question.answers.length !== question.answerIds.length ||
      question.answers.length !== question.answerProvenance.length ||
      question.answers.length !== question.quality.answerCount ||
      new Set(question.answerIds).size !== question.answerIds.length ||
      question.answerProvenance.some(({ answerId, sources }, index) =>
        answerId !== question.answerIds[index] || sources.some(source => !evidence.has(checksum(source))))) {
    ctx.addIssue({ code: 'custom', message: 'Answer identities, count and evidence must match the question.' });
  }
});

export const expansionSnapshotSchema = z.object({
  version: z.literal(2),
  asOf: z.iso.date(),
  knowledgeHash: digest,
  legacyHash: digest,
  questions: z.array(expansionQuestion).min(7).refine(questions => new Set(questions.map(q => q.id)).size === questions.length),
  rejected: z.array(z.object({ id: z.string(), reason: rejection })),
});

export const releaseManifestSchema = z.object({
  version: z.literal(2),
  snapshotSha256: digest,
  approvedOn: z.iso.date(),
  approvedBy: z.string().trim().min(1),
  reviewNote: z.string().trim().min(1),
});

export type ExpansionSnapshot = z.infer<typeof expansionSnapshotSchema>;
type ExpansionQuestion = z.infer<typeof expansionQuestion>;
type Rejection = z.infer<typeof rejection>;
type Evidence = z.infer<typeof evidenceSchema>;

const unique = <T>(values: T[]) => [...new Set(values)];
const sourceTrust = (source: Evidence) => {
  const host = new URL(source.url).hostname;
  if (host === 'www.roblox.com' && source.publisher === 'Onett') return 'official' as const;
  if (host === 'bee-swarm-simulator.fandom.com' || host === 'beeswarmsimulatorwiki.com') return 'documented-reference' as const;
  if (host === 'bssmeta.org' || host === 'bloxodes.com') return 'community-reference' as const;
  return undefined;
};

function assessQuality(question: Pick<ExpansionQuestion, 'answers' | 'difficulty' | 'provenance'>,
  versionSensitivity: ExpansionQuestion['quality']['versionSensitivity']): ExpansionQuestion['quality'] {
  const answerCount = question.answers.length;
  const aliasCoverage = question.answers.filter(answer => answer.aliases.length > 0).length;
  const sourceLevels = question.provenance.map(sourceTrust);
  const level = difficultyBand(question.difficulty);
  return {
    versionSensitivity,
    answerCount,
    answerDiversity: answerCount < 4 ? 'limited' : answerCount < 10 ? 'varied' : 'broad',
    aliasCoverage,
    sourceReliability: sourceLevels.every(level => level === 'official') ? 'official'
      : sourceLevels.every(level => level !== 'community-reference') ? 'documented-reference' : 'community-reference',
    ambiguity: 'checked',
    rankedEligible: versionSensitivity === 'stable' && answerCount >= 3 && level !== 'Endgame',
    dailyEligible: versionSensitivity === 'stable' && answerCount >= 2 && level !== 'Endgame',
  };
}

export function assessLegacyQuality(question: Pick<ExpansionQuestion, 'id' | 'answers' | 'difficulty' | 'provenance'>) {
  const sensitivity = /^(?:bee-stat|bee-gifted|equipment-recipe|item-recipe|amulet-(?:star|ant)-|mechanic-memory-fee|mob-(?:short-respawn|loot|drops))/.test(question.id)
    ? 'patch-sensitive' : 'stable';
  return assessQuality(question, sensitivity);
}

export function generateExpansion(raw: unknown, reviewed: Knowledge, rawLegacy: unknown): ExpansionSnapshot {
  const expansion = expansionKnowledgeSchema.parse(raw);
  const legacy = snapshotSchema.parse(rawLegacy);
  const sources = { ...reviewed.sources, ...expansion.sources };
  const entities = new Map([...reviewed.entities, ...expansion.entities].map(entity => [entity.id, entity]));
  if (entities.size !== reviewed.entities.length + expansion.entities.length ||
      Object.keys(sources).length !== Object.keys(reviewed.sources).length + Object.keys(expansion.sources).length) {
    throw new Error('Expansion identities and sources must be distinct.');
  }

  const resolveSources = (keys: string[]) => unique(keys).sort().map(key => {
    if (!Object.hasOwn(sources, key)) throw new Error(`Unknown expansion source: ${key}`);
    return sources[key];
  });
  for (const entity of expansion.entities) resolveSources(entity.sources);
  const legacyQuestions = legacy.questions.map(question => {
    const answerEvidence = question.answerIds.map(answerId => {
      const entity = entities.get(answerId);
      if (!entity) throw new Error(`Missing reviewed answer: ${answerId}`);
      const primary = resolveSources(entity.sources).filter(source => question.provenance.some(entry => checksum(entry) === checksum(source)));
      return { answerId, sources: primary.length ? primary : question.provenance };
    });
    return { ...question, version: 1, answerProvenance: answerEvidence, quality: assessLegacyQuality(question) };
  });

  const result = {
    version: 2 as const,
    asOf: expansion.asOf,
    legacyHash: checksum(legacy),
    knowledgeHash: checksum({ reviewed, expansion }),
    questions: legacyQuestions,
    rejected: [] as { id: string; reason: Rejection }[],
  };
  const tables = new Map(expansion.tables.map(table => [table.id, table]));
  if (tables.size !== expansion.tables.length || new Set(expansion.templates.map(template => template.id)).size !== expansion.templates.length) {
    throw new Error('Expansion table and template IDs must be unique.');
  }
  for (const table of tables.values()) {
    resolveSources(table.sources);
    if (new Set(table.rows.map(row => row.id)).size !== table.rows.length) throw new Error(`Duplicate entries in ${table.id}`);
    for (const row of table.rows) {
      if (!entities.has(row.id)) throw new Error(`Unknown expansion entity: ${row.id}`);
      resolveSources(row.sources ?? []);
    }
  }

  const ids = new Set(result.questions.map(question => question.id));
  const prompts = new Set(result.questions.map(question => normalizeAnswer(question.prompt)));
  const groups = new Set(result.questions.map(question => question.answerIds.join('|')));
  const kept = new Map<string, { template: ExpansionTemplate; answerIds: string[] }[]>();
  const asOf = Date.parse(expansion.asOf);
  for (const template of expansion.templates) {
    const reject = (reason: Rejection) => result.rejected.push({ id: template.id, reason });
    const table = tables.get(template.table);
    const knownFacts = new Set(table?.rows.flatMap(row => row.facts));
    if (!table || [...template.facts, ...template.exclude].some(fact => !knownFacts.has(fact))) {
      reject('incomplete-coverage');
      continue;
    }
    const rows = table.rows.filter(row => template.facts.every(fact => row.facts.includes(fact)) &&
      template.exclude.every(fact => !row.facts.includes(fact))).toSorted(byId);
    if (rows.length < 2) { reject('insufficient-variety'); continue; }
    const answerIds = rows.map(row => row.id);
    const prompt = normalizeAnswer(template.prompt);
    const group = answerIds.join('|');
    if (ids.has(template.id) || prompts.has(prompt) || groups.has(group)) { reject('duplicate'); continue; }
    const related = kept.get(table.id) ?? [];
    // Catch nearly synonymous prompts with the same starting clue and heavily overlapping answer sets.
    if (related.some(previous => previous.template.facts[0] === template.facts[0] &&
      answerIds.filter(id => previous.answerIds.includes(id)).length / new Set([...answerIds, ...previous.answerIds]).size >= .85)) {
      reject('near-duplicate');
      continue;
    }

    const allEvidence = resolveSources([...table.sources, ...table.rows.flatMap(row => row.sources ?? [])]);
    const pointsToKnownSources = allEvidence.every(source => sourceTrust(source) !== undefined);
    if (!pointsToKnownSources || rows.some(row => {
      const entity = entities.get(row.id)!;
      return 'status' in entity && entity.status !== 'verified';
    })) { reject('unverified-evidence'); continue; }
    if (allEvidence.some(source => Date.parse(source.retrievedAt) < asOf - evidenceMaxAgeMs || source.retrievedAt.slice(0, 10) > expansion.asOf)) {
      reject('outdated');
      continue;
    }

    const weights = new Map(answerIds.map(id => ({ id, hash: checksum([template.id, id]) }))
      .toSorted((a, b) => a.hash < b.hash ? -1 : 1)
      .map(({ id }, index) => [id, 10 + Math.round(index * 80 / (answerIds.length - 1))]));
    const answers = rows.map(row => {
      const entity = entities.get(row.id)!;
      return { label: entity.name, aliases: unique(entity.aliases).sort(), weight: weights.get(row.id)! };
    });
    const primary = sources[table.sources[0]];
    const versionSensitivity = template.versionSensitivity;
    const question = expansionQuestion.safeParse({
      id: template.id, prompt: template.prompt, category: template.category, difficulty: template.difficulty, version: template.version,
      answers, source: { url: primary.url, verifiedOn: primary.retrievedAt.slice(0, 10) }, rarity: 'provisional',
      answerIds, provenance: allEvidence,
      answerProvenance: rows.map(row => ({ answerId: row.id, sources: resolveSources([...table.sources, ...row.sources ?? []]) })),
      quality: assessQuality({ answers, difficulty: template.difficulty, provenance: allEvidence }, versionSensitivity),
    });
    if (!question.success) { reject('ambiguous-answers'); continue; }
    ids.add(template.id);
    prompts.add(prompt);
    groups.add(group);
    related.push({ template, answerIds });
    kept.set(table.id, related);
    result.questions.push(question.data);
  }
  result.questions.sort(byId);
  result.rejected.sort(byId);
  return expansionSnapshotSchema.parse(result);
}

export function validateRelease(rawSnapshot: unknown, rawRelease: unknown): ExpansionSnapshot {
  const snapshot = expansionSnapshotSchema.parse(rawSnapshot);
  const release = releaseManifestSchema.parse(rawRelease);
  if (release.approvedOn < snapshot.asOf || release.snapshotSha256 !== checksum(snapshot)) {
    throw new Error('The question snapshot does not match the approved release.');
  }
  return snapshot;
}
