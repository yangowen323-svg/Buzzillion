import { createHash } from 'node:crypto';
import { questionSchema, type Question } from '../game/schema';

export function questionChecksum(question: Question) {
  const { id, prompt, category, difficulty, answers, source, rarity } = questionSchema.parse(question);
  const base = { id, prompt, category, difficulty, answers, source, rarity };
  return createHash('sha256').update(JSON.stringify(base)).digest('hex');
}
