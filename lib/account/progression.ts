import { difficultyBand, type Question } from '../game/schema';
import { ROUND_COUNT } from '../game/engine';
import type { CategoryStat, Totals } from './contracts';

export const xpRules = {
  match: 20, performanceDivisor: 20,
  correct: { Beginner: 5, Intermediate: 7, Advanced: 10, Expert: 13, Endgame: 16 },
} as const;

export function calculateXp(levels: Question['difficulty'][], score: number, rules: typeof xpRules | {
  match: number; performanceDivisor: number; correct: Record<ReturnType<typeof difficultyBand>, number>;
} = xpRules) {
  if (!levels.length) return 0;
  return rules.match + levels.reduce((sum, level) => sum + rules.correct[difficultyBand(level)], 0)
    + Math.floor(score / rules.performanceDivisor);
}

const titles = ['Rookie Beekeeper', 'Pollen Collector', 'Honey Producer', 'Hive Specialist', 'Hive Expert', 'Master Beekeeper'];
const tierLevels = [1, 3, 6, 10, 15, 21];
const threshold = (level: number) => 50 * (level - 1) * level;

export function levelForXp(value: number) {
  const xp = Number.isFinite(value) ? Math.max(0, Math.floor(value)) : 0;
  const level = Math.floor((1 + Math.sqrt(1 + xp / 12.5)) / 2);
  const floor = threshold(level);
  return { level, title: titles[tierLevels.findLastIndex(tier => tier <= level)], progress: xp - floor, next: threshold(level + 1) - floor };
}

export function classification(lastDay: string | null, today = new Date().toISOString().slice(0, 10)) {
  const days = (Date.parse(today) - Date.parse(lastDay ?? '')) / 86_400_000;
  return days === 0 || days === 1;
}

type RoundForStats = { question: Pick<Question, 'category' | 'difficulty'>; outcome: 'correct' | 'timeout' | 'skipped'; points: number };

export function summarizeMatch(rounds: readonly RoundForStats[]) {
  if (rounds.length !== ROUND_COUNT) throw new Error('A complete Classic match is required.');
  const category: Record<string, { correct: number; total: number }> = {};
  const levels = new Set<string>();
  const correctLevels: Question['difficulty'][] = [];
  let score = 0;
  let rare = 0;
  let streak = 0;
  let bestStreak = 0;
  for (const round of rounds) {
    const stats = category[round.question.category] ??= { correct: 0, total: 0 };
    stats.total++;
    levels.add(difficultyBand(round.question.difficulty));
    if (round.outcome === 'correct') {
      stats.correct++;
      correctLevels.push(round.question.difficulty);
      score += round.points;
      if (round.points >= 86) rare++;
      bestStreak = Math.max(bestStreak, ++streak);
    } else {
      streak = 0;
    }
  }
  const correct = correctLevels.length;
  return { score, correct, incorrect: ROUND_COUNT - correct, difficulty: levels.size === 1 ? [...levels][0] : 'Mixed',
    category, xp: calculateXp(correctLevels, score), rare, bestStreak };
}

export const achievementCatalog = [
  ['first-flight', 'First Flight', 'Finish your first Classic match.'],
  ['perfect-hive', 'Perfect Hive', 'Answer all seven questions correctly in one match.'],
  ['honey-hoarder', 'Honey Hoarder', 'Earn 5,000 lifetime points.'],
  ['encyclopedia', 'Encyclopedia', 'Answer three questions correctly in each of the ten categories.'],
  ['dedicated-beekeeper', 'Dedicated Beekeeper', 'Play with at least one correct answer for seven consecutive UTC days.'],
  ['warm-wings', 'Warm Wings', 'Finish five matches with a correct answer.'],
  ['regular-forager', 'Regular Forager', 'Finish 25 matches with a correct answer.'],
  ['hundred-flights', 'Hundred Flights', 'Finish 100 matches with a correct answer.'],
  ['sweet-start', 'Sweet Start', 'Score 300 points in a match.'],
  ['golden-run', 'Golden Run', 'Score 500 points in a match.'],
  ['full-comb', 'Full Comb', 'Score 600 points in a match.'],
  ['quick-study', 'Quick Study', 'Answer 25 questions correctly.'],
  ['seasoned-scout', 'Seasoned Scout', 'Answer 100 questions correctly.'],
  ['three-day-bloom', 'Three-Day Bloom', 'Play with a correct answer for three consecutive UTC days.'],
  ['specialist', 'Specialist', 'Answer 25 questions correctly in any one category.'],
  ['legendary-knowledge', 'Legendary Knowledge', 'Answer ten questions correctly in each of five categories.'],
  ['supreme-beekeeper', 'Supreme Beekeeper', 'Reach level 21 and become a Master Beekeeper.'],
] as const;

type AchievementKey = typeof achievementCatalog[number][0];

export function achievementProgress(
  id: AchievementKey, totals: Totals | null,
  categoryStats: CategoryStat[], earned: boolean,
) {
  const best = totals?.best ?? 0;
  const qualifying = totals?.eligible_matches ?? 0;
  const correct = totals?.correct ?? 0;
  const streak = totals?.longest_streak ?? 0;
  const inCategories = (threshold: number) => categoryStats.filter(stat => stat.correct >= threshold).length;
  const bestCategory = Math.max(0, ...categoryStats.map(stat => stat.correct));
  const progress: Record<AchievementKey, readonly [number, number]> = {
    'first-flight': [totals?.matches ?? 0, 1],
    'perfect-hive': [Number(earned), 1],
    'honey-hoarder': [totals?.lifetime_score ?? 0, 5000],
    'encyclopedia': [inCategories(3), 10],
    'dedicated-beekeeper': [streak, 7],
    'warm-wings': [qualifying, 5],
    'regular-forager': [qualifying, 25],
    'hundred-flights': [qualifying, 100],
    'sweet-start': [best, 300],
    'golden-run': [best, 500],
    'full-comb': [best, 600],
    'quick-study': [correct, 25],
    'seasoned-scout': [correct, 100],
    'three-day-bloom': [streak, 3],
    'specialist': [bestCategory, 25],
    'legendary-knowledge': [inCategories(10), 5],
    'supreme-beekeeper': [totals?.xp ?? 0, threshold(21)],
  };
  const [value, target] = progress[id];
  return { value: earned ? target : Math.min(value, target), target };
}
