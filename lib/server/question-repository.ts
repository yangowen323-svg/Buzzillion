import { randomInt } from 'node:crypto';
import { difficultyBand, questionBankSchema, type Question, type QuestionFilters } from '../game/schema';
import { evidenceMaxAgeMs, snapshotSchema } from '../wiki/generate';
import { seedQuestions } from './questions';

export interface QuestionRepository {
  sample(count: number, filters: QuestionFilters): Promise<readonly Question[]>;
}

export function chooseBank(raw: unknown, now = Date.now()): { source: 'wiki' | 'seed'; questions: readonly Question[] } {
  const snapshot = snapshotSchema.safeParse(raw);
  if (snapshot.success) {
    const current = snapshot.data.questions.filter(question => question.provenance.every(source => Date.parse(source.retrievedAt) >= now - evidenceMaxAgeMs));
    const questions = questionBankSchema.safeParse(current);
    if (questions.success && questions.data.every(q => difficultyBand(q.difficulty) === q.difficulty)) {
      return { source: 'wiki', questions: questions.data };
    }
  }
  return { source: 'seed', questions: seedQuestions };
}

export function sampleQuestions(questions: readonly Question[], count: number, filters: QuestionFilters, random = randomInt): Question[] {
  if (!Number.isInteger(count) || count < 1 || count > questions.length) throw new Error('Invalid question count.');
  const remaining = [...questions];
  const result: Question[] = [];
  const categories = new Map<Question['category'], number>();
  const levels = new Map<ReturnType<typeof difficultyBand>, number>();
  const priority = (question: Question) => Number(!filters.category || question.category === filters.category) * 2
    + Number(!filters.difficulty || difficultyBand(question.difficulty) === filters.difficulty);
  for (let round = 0; round < count; round++) {
    let best = -Infinity;
    let options: number[] = [];
    for (let index = 0; index < remaining.length; index++) {
      const question = remaining[index];
      const diversity = (categories.get(question.category) ?? 0) * 2 + (levels.get(difficultyBand(question.difficulty)) ?? 0);
      // One priority step always outranks the maximum possible diversity penalty.
      const rank = priority(question) * (3 * count + 1) - diversity;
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
