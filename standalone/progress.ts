import { z } from 'zod';
import { matchScore, type Match } from './game';

const storageKey = 'buzzillion:standalone:v1';
const stat = z.object({ played: z.number().int().nonnegative(), best: z.number().int().nonnegative() });
const entry = z.object({
  id: z.uuid(), mode: z.enum(['Classic', 'Enhanced']), score: z.number().int().nonnegative(), correct: z.number().int().min(0).max(10),
});
const schema = z.object({
  xp: z.number().int().nonnegative(), Classic: stat, Enhanced: stat, recent: z.array(entry).max(12),
});
export type Progress = z.infer<typeof schema>;
export const emptyProgress: Progress = { xp: 0, Classic: { played: 0, best: 0 }, Enhanced: { played: 0, best: 0 }, recent: [] };

export function readProgress(): Progress {
  try {
    const result = schema.safeParse(JSON.parse(localStorage.getItem(storageKey) ?? 'null'));
    if (result.success) return result.data;
  } catch { /* Games remain playable when browser storage is unavailable. */ }
  return emptyProgress;
}

export function completed(progress: Progress, match: Match): Progress {
  if (match.phase !== 'results' || progress.recent.some(entry => entry.id === match.id)) return progress;
  const mode = match.mode;
  const score = matchScore(match);
  const current = progress[mode];
  return {
    ...progress, xp: progress.xp + 20 + Math.floor(score / 10),
    [mode]: { played: current.played + 1, best: Math.max(current.best, score) },
    recent: [{ id: match.id, mode, score, correct: match.rounds.filter(round => round.outcome === 'correct').length },
      ...progress.recent].slice(0, 12),
  };
}

export function writeProgress(progress: Progress) {
  try {
    localStorage.setItem(storageKey, JSON.stringify(progress));
    return true;
  } catch { return false; }
}
