import 'server-only';
import { z } from 'zod';
import { modes } from '../competitive/contracts';
import { questionChecksum } from '../wiki/question-lifecycle';
import type { SelectionBank, SelectionQuestion } from './question-repository';
import { seedQuestions } from './questions';
import type { database } from './supabase';
import { loadBank } from './wiki-bank';

type Database = ReturnType<typeof database>;
type SelectionMode = 'standard' | 'ranked' | 'daily' | 'practice';

const policySchema = z.record(z.string(), z.object({
  version: z.number().int().positive(),
  checksum: z.string().regex(/^[a-f0-9]{64}$/),
  state: z.enum(['draft', 'under_review', 'verified', 'published', 'deprecated']),
  rankedEligible: z.boolean(),
  dailyEligible: z.boolean(),
}));
type PlayPolicy = z.infer<typeof policySchema>;

export function eligibleQuestions(
  bank: SelectionBank, mode: SelectionMode, policy: PlayPolicy = {}, retired: ReadonlySet<string> = new Set(),
) {
  if ((mode === 'ranked' || mode === 'daily') && bank.source !== 'wiki') return [];
  const latest = new Map<string, SelectionQuestion>();
  const candidates = mode === 'practice' ? [...seedQuestions, ...bank.questions] : bank.questions;
  for (const question of candidates) {
    if (retired.has(question.id)) continue;
    const version = question.version ?? 1;
    const override = Object.hasOwn(policy, question.id) ? policy[question.id] : undefined;
    if (override && (override.state !== 'published' || override.version !== version ||
      override.checksum !== questionChecksum(question))) continue;
    if (version >= (latest.get(question.id)?.version ?? 1)) latest.set(question.id, question);
  }
  return [...latest.values()].filter(question => {
    const override = Object.hasOwn(policy, question.id) ? policy[question.id] : undefined;
    if (mode === 'ranked') return question.quality?.rankedEligible !== false && override?.rankedEligible !== false;
    if (mode === 'daily') return question.quality?.dailyEligible !== false && override?.dailyEligible !== false;
    return true;
  }).map(question => ({ ...question, version: question.version ?? 1 }));
}

export async function loadSelectionQuestions(db: Database | null, mode: SelectionMode, bank?: SelectionBank) {
  const current = bank ?? await loadBank();
  if ((mode === 'ranked' || mode === 'daily') && current.source !== 'wiki') return [];
  const retired = new Set((process.env.BUZZILLION_RETIRED_QUESTIONS ?? '').split(',').map(id => id.trim()).filter(Boolean));
  if (!db) return eligibleQuestions(current, mode, {}, retired);
  const { data, error } = await db.rpc('question_play_policy');
  const policy = policySchema.safeParse(data);
  if (error || !policy.success) throw new Error('Question publication policy is unavailable.');
  return eligibleQuestions(current, mode, policy.data, retired);
}

const contextSchema = z.object({
  mode: z.enum([...modes, 'private', 'solo-enhanced']), recent: z.array(z.string()),
}).nullable();

export async function multiplayerSelectionContext(db: Database, actor: string, scope: { offer: string } | { room: string } | null) {
  const { data, error } = await db.rpc('question_selection_context', {
    p_actor: actor, p_offer: scope && 'offer' in scope ? scope.offer : null,
    p_room: scope && 'room' in scope ? scope.room : null,
  });
  if (error) throw new Error('Match question history is unavailable.');
  return contextSchema.parse(data);
}
