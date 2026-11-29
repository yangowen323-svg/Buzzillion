import 'server-only';
import { createHmac } from 'node:crypto';
import type { database } from './supabase';

type Bucket = { key: string; max: number; seconds: number };

export class RateStorageUnavailable extends Error {}

export async function rateGate(db: ReturnType<typeof database>, secret: string, scope: string, buckets: readonly Bucket[]) {
  const keys = buckets.map(({ key }) => {
    const priority = key === 'all' || key.startsWith('all:') ? '0' : '1';
    return priority + createHmac('sha256', secret).update(JSON.stringify([scope, key])).digest('hex');
  });
  const { data, error } = await db.rpc('ops_gate', {
    p_keys: keys,
    p_limits: buckets.map(({ max }) => max),
    p_seconds: buckets.map(({ seconds }) => seconds),
  });
  if (error || typeof data !== 'boolean') throw new RateStorageUnavailable('Rate storage is unavailable');
  return data;
}

export function minute(key: string, max: number): Bucket {
  return { key, max, seconds: 60 };
}

type OperationEvent =
  | { event: 'auth_rejected' | 'auth_unavailable' | 'auth_throttled'; action: 'login' | 'register' | 'reset' | 'password' | 'google' | 'logout' | 'callback' }
  | { event: 'matchmaking_unavailable'; stage: 'rate' | 'guest_auth' | 'verification' | 'question_bank' | 'queue' | 'cleanup' }
  | { event: 'realtime_fallback'; reason: 'credentials_unavailable' | 'subscription_failed' }
  | { event: 'database_unavailable'; reason: 'configuration' | 'probe' };

export function operationLog(detail: OperationEvent) {
  if (detail.event === 'auth_throttled' && Math.random() >= 0.04) return;
  const fields = 'action' in detail ? { action:detail.action }
    : 'stage' in detail ? { stage:detail.stage } : { reason:detail.reason };
  const entry = JSON.stringify({ service: 'buzzillion', at: new Date().toISOString(), event:detail.event, ...fields });
  if (detail.event === 'auth_rejected' || detail.event === 'auth_throttled' || detail.event === 'realtime_fallback') console.warn(entry);
  else console.error(entry);
}
