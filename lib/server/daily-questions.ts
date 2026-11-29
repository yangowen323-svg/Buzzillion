import { createHmac } from 'node:crypto';
import { dailyRounds } from '../daily/contracts';
import type { Question } from '../game/schema';
import { privateDeck } from '../multiplayer/deck';
import { sampleQuestions } from './question-repository';
import { seedQuestions } from './questions';

export function generateDailyDeck(questions: readonly Question[], day: string, seed: string) {
  const ordered = [...questions].sort((left, right) => left.id < right.id ? -1 : Number(left.id > right.id));
  let counter = 0;
  function next(max: number) {
    const ceiling = 2 ** 32 - (2 ** 32 % max);
    for (;;) {
      const value = createHmac('sha256', seed).update(`buzzillion:daily:v1:${day}:${counter++}`).digest().readUInt32BE();
      if (value < ceiling) return value % max;
    }
  }
  return privateDeck(sampleQuestions(ordered, dailyRounds, {}, next));
}

export function generateDailyPractice(questions: readonly Question[], exclusions: readonly string[]) {
  const blocked = new Set(exclusions);
  const pool = new Map([...seedQuestions, ...questions].map(question => [question.id, question]));
  const available = [...pool.values()].filter(question => !blocked.has(question.id));
  return available.length < dailyRounds ? null : privateDeck(sampleQuestions(available, dailyRounds, {}));
}
