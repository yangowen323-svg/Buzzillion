import { z } from 'zod';

export const dailyRounds = 7;
export const dailyRoundSeconds = 25;

const attempt = { attemptId: z.uuid(), round: z.number().int().min(1).max(dailyRounds) };
const start = { day: z.iso.date(), requestId: z.uuid() };
export const dailyCommand = z.discriminatedUnion('action', [
  z.strictObject({ action: z.literal('official'), ...start }),
  z.strictObject({ action: z.literal('practice'), ...start }),
  z.strictObject({ action: z.literal('sync'), attemptId: z.uuid() }),
  z.strictObject({ action: z.literal('submit'), ...attempt, answer: z.string().trim().min(1).max(96) }),
  z.strictObject({ action: z.literal('skip'), ...attempt }),
  z.strictObject({ action: z.literal('next'), ...attempt }),
]);
export type DailyCommand = z.infer<typeof dailyCommand>;

export type DailyRound = { outcome: 'correct' | 'incorrect' | 'timeout' | 'skipped'; points: number };
export type DailyAttempt = {
  id: string;
  day: string;
  kind: 'official' | 'practice';
  phase: 'question' | 'reveal' | 'complete' | 'expired';
  serverNow: string;
  deadline: string | null;
  round: number;
  rounds: number;
  score: number;
  correct: number;
  results: DailyRound[];
  prompt: { text: string; category: string; difficulty: string } | null;
  feedbackContext?: string;
};
export type DailyStanding = { rank: number; username: string; score: number; correct: number };
export type DailyOverview = {
  day: string;
  serverNow: string;
  resetsAt: string;
  account: boolean;
  profile: boolean;
  official: DailyAttempt | null;
  practice: DailyAttempt | null;
  leaderboard: DailyStanding[];
  rank: number | null;
  streak: number;
};

export function dailyShareText(result: Pick<DailyAttempt, 'day' | 'score' | 'correct' | 'rounds'>, url: string) {
  return `Buzzillion Daily Challenge · ${result.day} UTC\n${result.score} pts · ${result.correct}/${result.rounds} correct\n${url}`;
}
