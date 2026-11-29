import { z } from 'zod';
import { loadoutSchema } from '../enhanced/contracts';
import { playerName } from '../multiplayer/contracts';
import { categories } from '../game/schema';
import type { Profile } from '../account/contracts';

export const modes = ['casual', 'ranked', 'casual-enhanced'] as const;
export type PublicMode = (typeof modes)[number];
export const queueCommand = z.discriminatedUnion('action', [
  z.object({ action: z.literal('status') }),
  z.object({ action: z.literal('join'), mode: z.enum(modes), name: playerName.optional(), loadout:loadoutSchema.optional() }),
  z.object({ action: z.literal('cancel'), ticket: z.uuid(), offer: z.uuid().optional() }),
  z.object({ action: z.literal('accept'), offer: z.uuid() }),
]);
export type QueueCommand = z.infer<typeof queueCommand>;
export type QueueStatus =
  | { state: 'idle'; notice?: string | null; deadline?: string; serverTime?: string }
  | { state: 'searching'; mode: PublicMode; ticket: string; serverTime: string; joinedAt: string; notice?: string }
  | { state: 'offered'; mode: PublicMode; ticket: string; serverTime: string; deadline: string; joinedAt: string; offer: string; ready: boolean; notice?: string }
  | { state: 'active'; mode: PublicMode; serverTime: string; roomId: string };

export const divisions = [
  { label: 'Worker Bee', minimum: 0, color: '#D5AB8D' },
  { label: 'Honey Bee', minimum: 800, color: '#F5C542' },
  { label: 'Gifted Bee', minimum: 1100, color: '#A8DDAA' },
  { label: 'Legendary Bee', minimum: 1400, color: '#95CFF7' },
  { label: 'Mythic Bee', minimum: 1700, color: '#D6B1F6' },
  { label: 'Supreme Beekeeper', minimum: 2000, color: '#F6DDA7' },
] as const;
export function divisionIndex(rating: number) {
  return divisions.findLastIndex((division) => rating >= division.minimum);
}

export const placementPage = z.coerce.number().int().min(1).max(500);
export const metrics = ['rating', 'classic', 'lifetime', 'wins', 'mastery'] as const;
export type Metric = (typeof metrics)[number];
export const leaderboardQuery = z.object({
  metric: z.enum(metrics).default('rating'),
  category: z.enum(categories).default('Bees'),
  search: z.string().trim().toLowerCase().regex(/^[a-z0-9_]{0,20}$/).default(''),
  player: z.string().trim().toLowerCase().regex(/^(?:[a-z][a-z0-9_]{2,19})?$/).default(''),
  page: placementPage.default(1),
});
export type BoardRow = { rank: number; username: string; avatar: Profile['avatar']; value: number };
export type Board = { rows: BoardRow[]; more: boolean; player: BoardRow | null };

export type RatingChange = {
  before: number; after: number; rated: boolean; abandoned: boolean;
  reason: 'rated' | 'low_participation' | 'repeat_opponents';
  repeatPairs: number; placements: number; placementTarget: number;
};
export type RankedMatch = {
  room_id: string; completed_at: string; place: number; score: number; correct: number;
  abandoned: boolean; rated: boolean; before: number; after: number;
};
export type RankedPlayer = {
  rating: number; peak: number; matches: number; rated_matches: number; wins: number; total_place: number;
};
export type RankedOverview = { player: RankedPlayer | null; placements: number; matches: RankedMatch[]; more: boolean };
