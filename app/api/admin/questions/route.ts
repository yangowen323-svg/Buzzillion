import { z } from 'zod';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { json, problem, readJson } from '@/lib/server/http';
import { ReviewError, reviewAdmin, reviewRpc } from '@/lib/server/review-admin';
import { loadBank, type SelectionQuestion } from '@/lib/server/wiki-bank';
import { expansionSnapshotSchema } from '@/lib/wiki/expansion';
import { questionChecksum } from '@/lib/wiki/question-lifecycle';
import {
  questionReviewChecklist, questionStates, type QuestionReviewDetail, type QuestionReviewEntry,
  type QuestionReviewHistory, type QuestionReviewPage, type QuestionRevision, type QuestionState,
} from '@/lib/wiki/review-contracts';

const id = z.string().min(1).max(120).regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/);
const version = z.number().int().min(1).max(1_000_000);
const filters = z.object({ id: id.optional(), version: z.coerce.number().pipe(version).optional(),
  page: z.coerce.number().int().min(1).max(100).default(1), q: z.string().trim().max(120).default(''),
  state: z.enum(questionStates).optional() });
const command = z.discriminatedUnion('action', [
  z.strictObject({ action: z.literal('track'), id, version, asDraft: z.boolean() }),
  z.strictObject({ action: z.literal('transition'), id, version, expected: z.enum(questionStates), state: z.enum(questionStates),
    note: z.string().trim().min(3).max(1200), checks: z.array(z.boolean()).length(questionReviewChecklist.length).optional(),
    rankedEligible: z.boolean().optional(), dailyEligible: z.boolean().optional() }),
]);

function secondReviewer() {
  const value = process.env.BUZZILLION_QUESTION_REVIEWERS ?? '2';
  if (value !== '1' && value !== '2') throw new ReviewError(503, 'Review configuration is invalid.');
  return value === '2';
}

function failure(error: unknown) {
  if (error instanceof ReviewError) return problem(error.message, error.status);
  if (error instanceof SyntaxError || error instanceof RangeError) return problem('Invalid question review request.', 400);
  return problem('Question review is temporarily unavailable.', 503);
}

async function reviewData(admin: Awaited<ReturnType<typeof reviewAdmin>>) {
  const [bank, staged, revisions] = await Promise.all([loadBank(), stagedQuestions(), reviewRpc<QuestionRevision[]>(admin, 'question_review_admin', 'list')]);
  const cards = new Map<string, { question: SelectionQuestion; revision: number; checksum: string; approved: boolean }>();
  function add(question: SelectionQuestion, approved: boolean) {
    const revision = question.version ?? 1;
    const key = `${question.id}:${revision}`;
    if (!cards.has(key)) cards.set(key, { question, revision, checksum: questionChecksum(question), approved });
  }
  if (bank.source === 'wiki') for (const question of bank.questions) add(question, true);
  for (const question of staged) add(question, false);
  const entries: QuestionReviewEntry[] = revisions.map(row => {
    const card = cards.get(`${row.id}:${row.version}`);
    const question = card?.checksum === row.checksum ? card.question : undefined;
    return { ...row, tracked: true, available: !!question, releaseApproved: !!(question && card?.approved), prompt: question?.prompt,
      category: question?.category, difficulty: question?.difficulty,
      rankedEligible: row.state === 'published' ? row.rankedEligible : question?.quality?.rankedEligible ?? !!question,
      dailyEligible: row.state === 'published' ? row.dailyEligible : question?.quality?.dailyEligible ?? !!question };
  });
  const tracked = new Set(entries.map(entry => `${entry.id}:${entry.version}`));
  const managed = new Set(entries.map(entry => entry.id));
  for (const [key, { question, revision, checksum, approved }] of cards) {
    if (!tracked.has(key)) entries.push({ id: question.id, version: revision, checksum,
      state: approved && !managed.has(question.id) ? 'published' : 'draft', tracked: false,
      available: true, releaseApproved: approved, prompt: question.prompt, category: question.category, difficulty: question.difficulty,
      rankedEligible: question.quality?.rankedEligible ?? true, dailyEligible: question.quality?.dailyEligible ?? true });
  }
  entries.sort((left, right) => left.id.localeCompare(right.id, 'en') || right.version - left.version);
  return { entries, cards };
}

let pendingStaged: Promise<readonly SelectionQuestion[]> | undefined;
function stagedQuestions() {
  pendingStaged ??= readFile(join(process.cwd(), 'data/wiki/questions.v2.json'), 'utf8')
    .then(file => expansionSnapshotSchema.parse(JSON.parse(file)).questions)
    .catch(() => []);
  return pendingStaged;
}

export async function GET(request: Request) {
  try {
    const admin = await reviewAdmin(request);
    const parsed = filters.safeParse(Object.fromEntries(new URL(request.url).searchParams));
    if (!parsed.success) return problem('Invalid question review filters.', 400);
    const query = parsed.data;
    const { entries, cards } = await reviewData(admin);
    if (query.id) {
      const entry = entries.find(row => row.id === query.id && (!query.version || row.version === query.version));
      if (!entry) return problem('This question revision is unavailable.', 404);
      const question = entry.available ? cards.get(`${entry.id}:${entry.version}`)?.question : null;
      const history = await reviewRpc<QuestionReviewHistory[]>(admin, 'question_review_admin', 'history', { id: entry.id });
      const evidence = question && expansionSnapshotSchema.shape.questions.element.safeParse(question);
      const answers = question?.answers.map((answer, index) => ({ ...answer,
        evidence: evidence?.success ? evidence.data.answerProvenance[index].sources.map(({ url, publisher }) => ({ url, publisher })) : undefined,
      }));
      return json({ entry, card: question && answers ? { answers, source: question.source, quality: question.quality } : null,
        history } satisfies QuestionReviewDetail);
    }
    const selected = entries.filter(row => (!query.state || row.state === query.state) &&
      (!query.q || `${row.id} ${row.prompt ?? ''}`.toLowerCase().includes(query.q.toLowerCase())));
    const start = (query.page - 1) * 20;
    return json({ page: query.page, hasMore: selected.length > start + 20,
      rows: selected.slice(start, start + 20), secondReviewer: secondReviewer() } satisfies QuestionReviewPage);
  } catch (error) { return failure(error); }
}

export async function POST(request: Request) {
  try {
    const admin = await reviewAdmin(request, true);
    const parsed = command.safeParse(await readJson(request, 5_000));
    if (!parsed.success) return problem('Check the question review details and try again.', 400);
    const input = parsed.data;
    const { entries, cards } = await reviewData(admin);
    const entry = entries.find(row => row.id === input.id && row.version === input.version);
    const card = cards.get(`${input.id}:${input.version}`);
    if (!entry) return problem('This question revision is unavailable.', 404);
    if (input.action === 'track') {
      if (!card) return problem('This question revision is unavailable.', 404);
      const baseline = entries.find(row => row.id === input.id && row.version < input.version && row.state === 'published' && !row.tracked);
      if (baseline) {
        await reviewRpc(admin, 'question_review_admin', 'track', { id: baseline.id, version: baseline.version,
          checksum: baseline.checksum, approvedBaseline: true, rankedEligible: baseline.rankedEligible, dailyEligible: baseline.dailyEligible });
      }
      return json(await reviewRpc<{ state: QuestionState }>(admin, 'question_review_admin', 'track', {
        id: input.id, version: input.version, checksum: card.checksum, approvedBaseline: card.approved && !input.asDraft,
        rankedEligible: entry.rankedEligible, dailyEligible: entry.dailyEligible,
      }));
    }
    if (input.state !== 'deprecated' && !entry.available) return problem('Deploy the validated revision before reviewing it.', 409);
    if (input.state === 'published' && !entry.releaseApproved) return problem('The validated release manifest must approve this exact revision before publication.', 409);
    if (input.state === 'verified' && !input.checks?.every(Boolean)) return problem('Complete the quality checklist before verifying.', 400);
    return json(await reviewRpc<{ state: QuestionState }>(admin, 'question_review_admin', 'transition', {
      id: input.id, version: input.version, checksum: entry.checksum, expected: input.expected, state: input.state,
      note: input.note, qualityConfirmed: input.checks?.every(Boolean), requiresSecondReviewer: secondReviewer(), releaseApproved: entry.releaseApproved,
      rankedEligible: !!input.rankedEligible && (card?.question.quality?.rankedEligible ?? true),
      dailyEligible: !!input.dailyEligible && (card?.question.quality?.dailyEligible ?? true),
    }));
  } catch (error) { return failure(error); }
}
