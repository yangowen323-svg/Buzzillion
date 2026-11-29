import 'server-only';
import type { AdminMissionOverview, MissionOverview, ProgressionPreview, RewardTransaction, Season, SeasonArchive, SeasonAudit, SeasonOverview } from '@/lib/season/contracts';
import { database } from './supabase';

type SeasonCommand = 'list' | 'audit' | 'transactions' | 'create' | 'configure' | 'schedule' | 'reward' | 'preview';
export class SeasonAdminError extends Error {
  constructor(readonly status: number, message: string) { super(message); }
}

export async function isSeasonAdmin(db: ReturnType<typeof database>, id: string) {
  const { data, error } = await db.from('season_admins').select('user_id').eq('user_id', id).maybeSingle();
  if (error) throw error;
  return Boolean(data);
}

export async function seasonOverview(db: ReturnType<typeof database>, id: string | null) {
  const { data, error } = await db.rpc('season_overview', { p_user: id });
  if (error || !data) throw new Error('Season data is temporarily unavailable.');
  return data as SeasonOverview;
}

export async function seasonArchive(db: ReturnType<typeof database>, id: string | null, page: number) {
  const { data, error } = await db.rpc('season_archive', { p_user: id, p_page: page });
  if (error || !data) throw new Error('The season archive is temporarily unavailable.');
  return data as SeasonArchive;
}

export async function missionOverview(db: ReturnType<typeof database>, id: string | null) {
  const { data, error } = await db.rpc('mission_overview', { p_user: id });
  if (error || !data) throw new Error('Mission data is temporarily unavailable.');
  return data as MissionOverview;
}

type SeasonAdminResults = {
  list: { seasons: Season[] }; audit: { rows: SeasonAudit[] }; transactions: { rows: RewardTransaction[] };
  create: { season: Season }; configure: { season: Season }; schedule: { season: Season };
  reward: { season: Season }; preview: { season: Season; preview: ProgressionPreview };
};

async function adminRpc<T>(db: ReturnType<typeof database>, rpc: 'season_admin' | 'mission_admin', id: string, action: string, input: object) {
  const { data, error } = await db.rpc(rpc, { p_user: id, p_action: action, p_data: input });
  if (error?.code === '42501' || data?.error === 'forbidden') throw new SeasonAdminError(403, 'Season administrator access is required.');
  if (error?.code === '22023' || data?.error === 'invalid') throw new SeasonAdminError(400, 'Check the settings and try again.');
  if (data?.error === 'season_unavailable') throw new SeasonAdminError(409, 'That season or reward is unavailable.');
  if (data?.error === 'conflict') throw new SeasonAdminError(409, 'This change conflicts with an existing schedule or reward.');
  if (error || !data || data.error) throw new Error('Season administration is temporarily unavailable.');
  return data as T;
}

export function seasonAdmin<A extends SeasonCommand>(db: ReturnType<typeof database>, id: string, action: A, data: object = {}) {
  return adminRpc<SeasonAdminResults[A]>(db, 'season_admin', id, action, data);
}

export function missionAdmin(db: ReturnType<typeof database>, id: string, action: 'overview' | 'save', data: object = {}) {
  return adminRpc<AdminMissionOverview>(db, 'mission_admin', id, action, data);
}
