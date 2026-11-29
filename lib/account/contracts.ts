import { z } from 'zod';

export const usernameSchema = z.string().trim().toLowerCase().regex(/^[a-z][a-z0-9_]{2,19}$/, 'Use 3–20 letters, numbers or underscores, starting with a letter.');
export const avatars = ['amber', 'orchid', 'jade', 'sky', 'coral', 'ivory'] as const;
export const profileInput = z.object({ username: usernameSchema, avatar: z.enum(avatars), visibility: z.enum(['private', 'public']) });
export const preferencesInput = z.object({ sound: z.boolean(), reducedMotion: z.boolean() });
export const guestMatchInput = z.object({ id: z.uuid(), playedAt: z.iso.datetime(), score: z.number().int().min(0).max(700), correct: z.number().int().min(0).max(7) });

export type Profile = z.infer<typeof profileInput> & { created_at: string };
export type Preferences = z.infer<typeof preferencesInput>;
export type GuestMatch = z.infer<typeof guestMatchInput>;
export type Match = {
  id: string; mode: 'classic'; score: number; correct: number; incorrect: number; difficulty: string;
  category_summary: Record<string, { total: number; correct: number }>;
  completed_at: string; duration_ms: number; xp: number;
};
export type Totals = {
  matches: number; eligible_matches: number; best: number; lifetime_score: number; correct: number; incorrect: number;
  xp: number; streak: number; longest_streak: number; last_play_day: string | null;
};
export type CategoryStat = { category: string; correct: number; total: number };
export type AchievementAward = { key: string; earned_at: string };
export type CareerAchievement = {
  key: string; title: string; description: string; earnedAt: string | null; progress: number; target: number;
};
export type ExtendedAchievements = { enhanced: Record<string, string>; career: CareerAchievement[] };
export type Viewer =
  | { state: 'offline' | 'guest' }
  | { state: 'onboarding'; preferences: null }
  | { state: 'account'; profile: Profile; preferences: Preferences | null };

export type PlayerData = {
  totals: Totals | null; categories: CategoryStat[]; achievements: AchievementAward[];
  matches: Match[]; guest: GuestMatch[]; hasMore: boolean;
  extendedAchievements?: ExtendedAchievements;
};
