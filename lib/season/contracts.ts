import { z } from 'zod';
import { categories } from '@/lib/game/schema';

export type SeasonReward = { level: number; cosmetic: string; earned: boolean; earnedAt?: string | null };
export type SeasonStanding = { rank: number; username: string; value: number };
export type Season = {
  id: string; name: string; status: 'upcoming' | 'active' | 'completed'; startsAt: string | null; endsAt: string | null;
  durationDays: number; maxLevel: number; resetPercent: number; xp: number; level: number;
  rewards: SeasonReward[]; xpLeaderboard: SeasonStanding[]; rankedLeaderboard: SeasonStanding[];
  ranked: { rating: number; matches: number; wins: number } | null;
};
export type SeasonOverview = { current: Season | null; upcoming: Season | null; archive: Season[]; serverNow: string };
export type SeasonArchive = { archive: Season[]; page: number; hasMore: boolean };
export const archivePageLimit = 1_000;
export const archivePageNumber = z.string().regex(/^[1-9][0-9]{0,3}$/).transform(Number).refine(page => page <= archivePageLimit);

export const missionDurations = ['daily', 'weekly'] as const;
export const missionKinds = ['matches', 'score', 'correct', 'rare', 'streak', 'category', 'daily', 'abilities', 'modes'] as const;
export const missionModes = ['classic', 'private', 'casual', 'ranked', 'enhanced', 'daily'] as const;
export const missionModeLabels: Record<string, string> = {
  classic: 'Classic', private: 'Private Classic', casual: 'Casual Classic', ranked: 'Ranked Classic',
  enhanced: 'Enhanced', daily: 'Daily Challenge',
};
const slug = z.string().trim().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/).max(64);
const dateTime = z.iso.datetime({ offset: true });
const seasonId = z.uuid();
const seasonName = z.string().trim().min(3).max(80);
const level = z.number().int().min(1).max(100);
const seasonXp = z.number().int().min(0).max(1_000_000);

export const missionDefinitionInput = z.strictObject({
  key: z.string().trim().regex(/^[a-z][a-z0-9-]{1,59}$/), title: z.string().trim().min(1).max(72), description: z.string().trim().min(1).max(240),
  duration: z.enum(missionDurations), kind: z.enum(missionKinds),
  target: z.number().int().min(1).max(10_000), xp: z.number().int().min(1).max(500),
  modes: z.array(z.enum(missionModes)).min(1).max(missionModes.length).refine(modes => modes.length === new Set(modes).size),
  category: z.enum(categories).optional(), enabled: z.boolean(),
}).superRefine((data, context) => {
  const issue = (path: 'category' | 'modes' | 'target', message: string) => context.addIssue({ code: 'custom', path: [path], message });
  if ((data.kind === 'category') !== Boolean(data.category)) issue('category', 'Category missions require a category.');
  if (data.kind === 'daily' && (data.modes.length !== 1 || data.modes[0] !== 'daily')) issue('modes', 'Use only Daily Challenge for official Daily Challenge missions.');
  if (data.kind === 'daily' && data.target > (data.duration === 'daily' ? 1 : 7)) issue('target', 'Daily Challenge targets cannot exceed the number of days in the rotation.');
  if (data.kind === 'abilities' && (data.modes.length !== 1 || data.modes[0] !== 'enhanced')) issue('modes', 'Use only Enhanced for ability missions.');
  if (data.kind === 'modes' && (data.target < 2 || data.target > data.modes.length)) issue('target', 'Mode targets must be between two and the number of eligible modes.');
  if (data.kind === 'streak' && data.target > 20) issue('target', 'The streak target can be at most 20.');
});

export type MissionDefinition = z.infer<typeof missionDefinitionInput>;
export type Mission = Pick<MissionDefinition, 'key' | 'title' | 'description' | 'duration' | 'kind' | 'target' | 'xp'> & {
  startsAt: string; endsAt: string; progress: number; completedAt: string | null;
  modes: string[]; category?: string | null;
};
export type SeasonAchievement = { key: string; title: string; description: string; earnedAt: string | null; progress: number; target: number };
export type MissionOverview = { daily: Mission[]; weekly: Mission[]; achievements: SeasonAchievement[] };
export type SeasonResponse = { state: 'offline' } | {
  state: 'guest' | 'account'; overview: SeasonOverview; missions: MissionOverview | null; reducedMotion?: boolean;
};
export type SeasonArchiveResponse = { state: 'offline' } | (SeasonArchive & {
  state: 'guest' | 'account'; reducedMotion?: boolean;
});

export type SeasonAudit = { id: number; userId: string | null; action: string; details: object | null; createdAt: string };
export type MissionAudit = { actorId: string | null; action: string; key: string; before: object | null; after: object | null; createdAt: string };
export type RewardTransaction = { kind: 'xp' | 'reward' | 'cosmetic'; userId: string; seasonId: string | null; at: string; detail: string; xp: number | null };
export type AdminMissionDefinition = Omit<MissionDefinition, 'category'> & { category?: MissionDefinition['category'] | null; effectiveOn: string | null };
export type AdminMissionOverview = { definitions: AdminMissionDefinition[]; daily: Mission[]; weekly: Mission[]; audit: MissionAudit[] };
export type SeasonAdminOverview = { seasons: Season[]; audit: SeasonAudit[]; missions: AdminMissionOverview; transactions: RewardTransaction[] };
export type ProgressionPreview = { xp: number; level: number; nextLevelXp: number | null };
export type DailyValidation = { status: 'valid' | 'unavailable'; source: 'wiki' | 'seed' | null; rounds: number; stored: boolean };

const seasonSettings = z.strictObject({
  name: seasonName, durationDays: z.number().int().min(1).max(365), maxLevel: level, resetPercent: z.number().int().min(0).max(100),
});
export const seasonAdminInput = z.discriminatedUnion('action', [
  z.strictObject({ action: z.literal('create'), data: seasonSettings }),
  z.strictObject({ action: z.literal('configure'), data: seasonSettings.partial().extend({ seasonId }) }),
  z.strictObject({ action: z.literal('schedule'), data: z.strictObject({ seasonId, startsAt: dateTime, endsAt: dateTime.optional() })
    .refine(data => {
      if (!data.endsAt) return true;
      const length = Date.parse(data.endsAt) - Date.parse(data.startsAt);
      return length > 0 && length <= 365 * 86_400_000;
    }, { path: ['endsAt'], message: 'The end must be within 365 days of the start.' }) }),
  z.strictObject({ action: z.literal('reward'), data: z.strictObject({ seasonId, level, cosmetic: slug.nullable() }) }),
  z.strictObject({ action: z.literal('preview'), data: z.strictObject({ seasonId, xp: seasonXp }) }),
  z.strictObject({ action: z.literal('mission'), data: missionDefinitionInput }),
  z.strictObject({ action: z.literal('validateDaily') }),
]);

export type SeasonAdminCommand = z.infer<typeof seasonAdminInput>;
