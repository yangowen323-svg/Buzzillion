import 'server-only';
import { database } from './supabase';
import type { RankedOverview } from '../competitive/contracts';

export async function rankOverview(userId: string, page = 1): Promise<RankedOverview> {
  const { data, error } = await database(true).rpc('rank_overview', { p_user: userId, p_page: page });
  if (error || !data) throw new Error('Competitive history is unavailable.');
  return data as RankedOverview;
}

export async function exportRanked(userId: string) {
  const db = database(true);
  const stats = await rankOverview(userId);
  const matches = [];
  for (let from = 0;; from += 500) {
    const { data, error } = await db.from('rank_results')
      .select('room_id,completed_at,place,score,correct,abandoned,rated,before,after').eq('user_id', userId)
      .order('completed_at', { ascending: false }).order('room_id', { ascending: false }).range(from, from + 499);
    if (error) throw new Error('Competitive export is unavailable.');
    matches.push(...data);
    if (data.length < 500) break;
  }
  return { player: stats.player, matches };
}

export async function publicRanked(username: string) {
  const { data, error } = await database(true).from('rank_players')
    .select('rating,peak,wins,profiles!inner(username,visibility)')
    .eq('profiles.username', username).eq('profiles.visibility', 'public').gt('rated_matches', 0).maybeSingle();
  if (error) throw new Error('Public rating is unavailable.');
  return data;
}
