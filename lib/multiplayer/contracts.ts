import { z } from 'zod';
import type { PublicMode, RatingChange } from '../competitive/contracts';
import { abilityId, loadoutSchema, type EnhancedView } from '../enhanced/contracts';
import { questionFiltersSchema } from '../game/schema';

export const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export const roomCode = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-HJ-NP-Z2-9]{6}$/);
export const playerName = z
  .string()
  .trim()
  .min(2)
  .max(20)
  .regex(/^[A-Za-z0-9_ -]+$/);
export const roomSettings = z.object({
  rounds: z.literal([5, 7, 10, 15]),
  seconds: z.literal([15, 25, 30, 45]),
  maxPlayers: z.number().int().min(2).max(12),
  guests: z.boolean(),
  filters: questionFiltersSchema,
  enhanced: z.boolean().optional(),
});
export type RoomSettings = z.infer<typeof roomSettings>;
export const defaultSettings: RoomSettings = {
  rounds: 7,
  seconds: 25,
  maxPlayers: 8,
  guests: true,
  filters: {},
};
const room = z.object({ roomId: z.uuid() });
export const roomCommand = z.discriminatedUnion('action', [
  z.object({ action: z.literal('create'), name: playerName, requestId: z.uuid(), settings: roomSettings }),
  z.object({ action: z.literal('solo'), requestId: z.uuid(), loadout: loadoutSchema }),
  z.object({ action: z.literal('join'), name: playerName, code: roomCode }),
  room.extend({ action: z.literal('sync'), connect: z.boolean().optional(), realtimeFallback: z.literal(true).optional() }),
  room.extend({ action: z.literal('ready'), ready: z.boolean() }),
  room.extend({
    action: z.literal('settings'),
    version: z.number().int().nonnegative(),
    settings: roomSettings,
  }),
  room.extend({ action: z.literal('start'), version: z.number().int().nonnegative() }),
  room.extend({ action: z.literal('remove'), target: z.uuid() }),
  room.extend({
    action: z.literal('submit'),
    round: z.number().int().min(1).max(15),
    answer: z.string().trim().min(1).max(120),
  }),
  room.extend({ action: z.literal('leave') }),
  room.extend({ action: z.literal('loadout'), loadout: loadoutSchema }),
  room.extend({ action: z.literal('ability'), round:z.number().int().min(1).max(15), ability:abilityId, requestId:z.uuid() }),
]);
export type RoomCommand = z.infer<typeof roomCommand>;

export type RoomMember = {
  id: string;
  name: string;
  guest: boolean;
  ready: boolean;
  connected: boolean;
  spectator: boolean;
  submitted: boolean;
  score: number;
  place: number;
};
export type PublicPrompt = { id: string; prompt: string; category: string; difficulty: string };
export type RoundResult = {
  round: number;
  question: PublicPrompt;
  distribution: { answer: string; count: number }[];
  scores: { id: string; answer: string | null; points: number }[];
};
export type RoomView = {
  id: string;
  code?: string;
  mode?: PublicMode | 'solo-enhanced';
  enhanced?: EnhancedView;
  rating?: RatingChange;
  version: number;
  phase: 'lobby' | 'countdown' | 'question' | 'reveal' | 'results';
  me: string;
  host?: string;
  round: number;
  settings: RoomSettings;
  serverTime: string;
  deadline: string | null;
  question: PublicPrompt | null;
  members: RoomMember[];
  results: RoundResult[];
  xp: number;
  feedbackContext?: string;
};
export type RoomResponse = {
  view: RoomView;
  notice?: string;
  realtime?: { url: string; key: string; token: string; expires: number };
};
export type MultiplayerStats = {
  matches: number;
  best: number;
  total_score: number;
  correct: number;
  rounds: number;
  xp: number;
};

export type MultiplayerResult = {
  room_id: string;
  completed_at: string;
  score: number;
  correct: number;
  rounds: number;
  place: number;
  xp: number;
};
