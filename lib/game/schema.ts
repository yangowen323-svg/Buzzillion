import { z } from 'zod';

export const categories = ['Bees', 'Fields', 'Equipment', 'Items', 'Mobs and bosses', 'NPCs', 'Quests', 'Amulets', 'Stickers', 'Game mechanics'] as const;
export const generatedDifficulty = ['Beginner', 'Intermediate', 'Advanced', 'Expert', 'Endgame'] as const;
export const difficulty = [...generatedDifficulty, 'Easy', 'Medium', 'Hard'] as const;

export function difficultyBand(level: typeof difficulty[number]): typeof generatedDifficulty[number] {
  if (level === 'Easy') return 'Beginner';
  if (level === 'Medium') return 'Intermediate';
  if (level === 'Hard') return 'Advanced';
  return level;
}

export const questionFiltersSchema = z.object({
  category: z.enum(categories).optional(),
  difficulty: z.enum(generatedDifficulty).optional(),
});
export type QuestionFilters = z.infer<typeof questionFiltersSchema>;
export const normalizeAnswer = (value: string) =>
  value.normalize('NFKD').toLowerCase().replace(/\+/g, 'plus').replace(/\p{M}/gu, '').replace(/[^\p{L}\p{N}]/gu, '');

const answerSchema = z.object({
  label: z.string().trim().min(1),
  aliases: z.array(z.string().trim().min(1)),
  weight: z.number().int().min(1).max(100),
});

export const questionSchema = z.object({
  id: z.string().regex(/^[a-z0-9-]+$/),
  version: z.number().int().positive().optional(),
  prompt: z.string().trim().min(1),
  category: z.enum(categories),
  difficulty: z.enum(difficulty),
  answers: z.array(answerSchema).min(2),
  source: z.object({ url: z.url({ protocol: /^https$/ }), verifiedOn: z.iso.date() }),
  rarity: z.literal('provisional'),
}).superRefine(({ answers }, ctx) => {
  const used = new Set<string>();
  for (const [index, answer] of answers.entries()) {
    const keys = new Set([answer.label, ...answer.aliases].map(normalizeAnswer));
    for (const key of keys) {
      if (!key || used.has(key)) ctx.addIssue({ code: 'custom', path: ['answers', index], message: 'Answer keys must be nonempty and belong to one answer.' });
      used.add(key);
    }
  }
});

export const questionBankSchema = z.array(questionSchema).min(7).refine(
  questions => new Set(questions.map(question => question.id)).size === questions.length,
  'Question IDs must be unique.',
);

export type Question = z.infer<typeof questionSchema>;
export type PublicQuestion = Pick<Question, 'id' | 'prompt' | 'category' | 'difficulty'>;
