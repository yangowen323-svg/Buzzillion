import { createHash } from 'node:crypto';
import { z } from 'zod';
import { normalizeAnswer, questionSchema } from '../game/schema';
import { evidenceSchema, type Entity, type Knowledge } from './knowledge';
import { buildCandidates } from './templates';
import { byId, relations } from './normalize';

const generatedQuestion = questionSchema.safeExtend({
  answerIds: z.array(z.string()).min(2),
  provenance: z.array(evidenceSchema).min(1),
});

const rejection = z.enum(['incomplete-coverage', 'insufficient-variety', 'duplicate', 'needs-review', 'outdated', 'ambiguous-answers']);
export const snapshotSchema = z.object({
  version: z.literal(1),
  knowledgeHash: z.string().regex(/^[a-f0-9]{64}$/),
  asOf: z.iso.date(),
  questions: z.array(generatedQuestion),
  rejected: z.array(z.object({ id: z.string(), reason: rejection })),
});
type Rejection = z.infer<typeof rejection>;
export type QuestionSnapshot = z.infer<typeof snapshotSchema>;

const hash = (input: string) => createHash('sha256').update(input).digest('hex');
export const evidenceMaxAgeMs = 365 * 86_400_000;

export function generateQuestions(knowledge: Knowledge): QuestionSnapshot {
  const available = new Set(knowledge.complete);
  const seenIds = new Set<string>();
  const seenAnswers = new Set<string>();
  const seenPrompts = new Set<string>();
  const lookup = new Map(knowledge.entities.map(entity => [entity.id, entity]));
  const asOf = Date.parse(knowledge.asOf);
  const earliest = asOf - evidenceMaxAgeMs;
  const result: QuestionSnapshot = { version: 1, knowledgeHash: hash(JSON.stringify(knowledge)), asOf: knowledge.asOf, questions: [], rejected: [] };
  for (const candidate of buildCandidates(knowledge)) {
    const reject = (reason: Rejection) => result.rejected.push({ id: candidate.id, reason });
    if (!available.has(candidate.coverage)) { reject('incomplete-coverage'); continue; }
    const facts = new Map<string, Entity>();
    for (const fact of [...candidate.scope, ...candidate.anchors]) facts.set(fact.id, fact);
    for (const answer of candidate.answers) {
      for (const [related] of relations(answer)) {
        const entity = lookup.get(related);
        if (entity) facts.set(related, entity);
      }
    }
    if ([...facts.values()].some(entity => entity.status !== 'verified')) { reject('needs-review'); continue; }
    if (candidate.answers.length < 2) { reject('insufficient-variety'); continue; }
    const answers = candidate.answers.toSorted(byId);
    const answerIds = answers.map(answer => answer.id);
    const equivalence = answerIds.join('|');
    const prompt = normalizeAnswer(candidate.prompt);
    if (seenIds.has(candidate.id) || seenPrompts.has(prompt) || seenAnswers.has(equivalence)) { reject('duplicate'); continue; }
    const allSourceIds = [...new Set([...facts.values()].flatMap(entity => entity.sources))].sort();
    const preferred = [...candidate.anchors, ...answers].flatMap(entity => entity.sources);
    const primary = knowledge.sources[preferred[0]];
    const evidence = allSourceIds.map(key => knowledge.sources[key]);
    if (evidence.some(source => Date.parse(source.retrievedAt) < earliest || source.retrievedAt.slice(0, 10) > knowledge.asOf)) {
      reject('outdated'); continue;
    }
    // An integer rank makes scores distinct within the question. The stable order is provisional and uncalibrated.
    const order = answers.map(answer => ({ id: answer.id, key: hash(`${candidate.id}:${answer.id}`) }))
      .sort((a, b) => a.key < b.key ? -1 : a.key > b.key ? 1 : 0);
    const weights = new Map(order.map(({ id }, rank) => [id, 10 + Math.round(rank * 80 / (order.length - 1))]));
    const parsed = generatedQuestion.safeParse({
      id: candidate.id, prompt: candidate.prompt, category: candidate.category, difficulty: candidate.difficulty,
      answers: answers.map(entity => ({ label: entity.name, aliases: entity.aliases, weight: weights.get(entity.id) })),
      source: { url: primary.url, verifiedOn: primary.retrievedAt.slice(0, 10) }, rarity: 'provisional',
      answerIds, provenance: evidence,
    });
    if (!parsed.success) { reject('ambiguous-answers'); continue; }
    seenIds.add(candidate.id);
    seenPrompts.add(prompt);
    seenAnswers.add(equivalence);
    result.questions.push(parsed.data);
  }
  result.questions.sort(byId);
  result.rejected.sort(byId);
  return result;
}

export function validateSnapshot(raw: unknown, knowledge: Knowledge): QuestionSnapshot {
  const snapshot = snapshotSchema.parse(raw);
  if (snapshot.questions.length < 7 || JSON.stringify(snapshot) !== JSON.stringify(generateQuestions(knowledge))) {
    throw new Error('Snapshot diverges from verified knowledge and deterministic templates or contains fewer than seven questions.');
  }
  return snapshot;
}
