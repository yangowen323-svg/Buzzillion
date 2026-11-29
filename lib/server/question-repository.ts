import { randomInt } from 'node:crypto';
import { difficultyBand, questionBankSchema, type Question, type QuestionFilters } from '../game/schema';
import { assessLegacyQuality, type ExpansionSnapshot } from '../wiki/expansion';
import { evidenceMaxAgeMs, snapshotSchema } from '../wiki/generate';
import { seedQuestions } from './questions';

export type SelectionQuestion = Question & { quality?: Partial<ExpansionSnapshot['questions'][number]['quality']> };
export type SelectionBank = { source: 'wiki' | 'seed'; questions: readonly SelectionQuestion[] };

export interface QuestionRepository {
  sample(count: number, filters: QuestionFilters): Promise<readonly Question[]>;
}

export function chooseBank(raw: unknown, now = Date.now()): SelectionBank {
  const snapshot = snapshotSchema.safeParse(raw);
  if (snapshot.success) {
    const current = snapshot.data.questions.filter(question => question.provenance.every(source => Date.parse(source.retrievedAt) >= now - evidenceMaxAgeMs));
    const questions = questionBankSchema.safeParse(current);
    if (questions.success && questions.data.every(q => difficultyBand(q.difficulty) === q.difficulty)) {
      return { source: 'wiki', questions: questions.data.map((question, index) => ({
        ...question, quality: assessLegacyQuality(current[index]),
      })) };
    }
  }
  return { source: 'seed', questions: seedQuestions };
}

export function sampleQuestions(
  questions: readonly Question[], count: number, filters: QuestionFilters,
  random = randomInt, recent: readonly string[] = [],
): Question[] {
  if (!Number.isInteger(count) || count < 1 || count > questions.length) throw new Error('Invalid question count.');
  const remaining = [...questions];
  const result: Question[] = [];
  const categories = new Map<Question['category'], number>();
  const levels = new Map<ReturnType<typeof difficultyBand>, number>();
  const seen = new Map<string, number>();
  for (const id of recent) seen.set(id, (seen.get(id) ?? 0) + 1);
  const priority = (question: Question) => Number(!filters.category || question.category === filters.category) * 2
    + Number(!filters.difficulty || difficultyBand(question.difficulty) === filters.difficulty);
  const diversityRange = 3 * count + 1;
  const priorityStep = diversityRange * (recent.length + 1);
  for (let round = 0; round < count; round++) {
    let best = -Infinity;
    let options: number[] = [];
    for (let index = 0; index < remaining.length; index++) {
      const question = remaining[index];
      const diversity = (categories.get(question.category) ?? 0) * 2 + (levels.get(difficultyBand(question.difficulty)) ?? 0);
      // Preserve explicit filter preferences, then avoid repeat exposure, then balance the deck.
      const rank = priority(question) * priorityStep - (seen.get(question.id) ?? 0) * diversityRange - diversity;
      if (rank > best) { best = rank; options = []; }
      if (rank === best) options.push(index);
    }
    const [picked] = remaining.splice(options[random(options.length)], 1);
    result.push(picked);
    categories.set(picked.category, (categories.get(picked.category) ?? 0) + 1);
    const level = difficultyBand(picked.difficulty);
    levels.set(level, (levels.get(level) ?? 0) + 1);
  }
  return result;
}
