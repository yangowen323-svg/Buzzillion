import { z } from 'zod';

const defaults = { sound: false, reducedMotion: false };
const storageKey = 'buzzillion:v1';
const recordSchema = z.object({
  id: z.uuid(),
  playedAt: z.iso.datetime(),
  score: z.number().int().min(0).max(700),
  correct: z.number().int().min(0).max(7),
});
export type MatchRecord = z.infer<typeof recordSchema>;
const saveSchema = z.object({
  settings: z.object({ sound: z.boolean(), reducedMotion: z.boolean() }),
  history: z.array(recordSchema),
});
export type Save = z.infer<typeof saveSchema>;
export const emptySave: Save = { settings: defaults, history: [] };

export function loadSave(): Save {
  try {
    const parsed = saveSchema.safeParse(JSON.parse(localStorage.getItem(storageKey) ?? 'null'));
    return parsed.success ? parsed.data : emptySave;
  } catch {
    return emptySave;
  }
}

export function writeSave(save: Save) {
  try {
    localStorage.setItem(storageKey, JSON.stringify(save));
    return true;
  } catch {
    return false;
  }
}

export function recordMatch(save: Save, record: MatchRecord): Save {
  return save.history.some(match => match.id === record.id)
    ? save
    : { ...save, history: [record, ...save.history] };
}
