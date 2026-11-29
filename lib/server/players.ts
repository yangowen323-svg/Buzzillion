import 'server-only';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { AchievementAward, CategoryStat, ExtendedAchievements, GuestMatch, Match, PlayerData, Preferences, Profile, Totals } from '../account/contracts';
import type { summarizeMatch } from '../account/progression';
import { exportRanked } from './ranked';
import { cosmeticsExport } from './cosmetics';
import { database } from './supabase';
import type { MultiplayerResult, MultiplayerStats } from '../multiplayer/contracts';
import type { EnhancedOverview } from '../enhanced/contracts';

const profileFields = 'username,avatar,visibility,created_at';
const matchFields = 'id,mode,score,correct,incorrect,difficulty,category_summary,completed_at,duration_ms,xp';
const guestFields = 'id,played_at,score,correct';

function checked<T>(result: { data: unknown; error: unknown }, message = 'Player data is unavailable.') {
  if (result.error) throw new Error(message);
  return result.data as T;
}

export async function profileFor(db: SupabaseClient, userId: string): Promise<Profile | null> {
  return checked(await db.from('profiles').select(profileFields).eq('user_id', userId).maybeSingle());
}

export async function publicProfile(db: SupabaseClient, username: string): Promise<Profile | null> {
  return checked(await db.from('profiles').select(profileFields).eq('username', username).eq('visibility', 'public').maybeSingle());
}

export async function preferencesFor(db: SupabaseClient, userId: string): Promise<Preferences | null> {
  const row = checked<{ sound: boolean; reduced_motion: boolean } | null>(
    await db.from('player_preferences').select('sound,reduced_motion').eq('user_id', userId).maybeSingle());
  return row && { sound: row.sound, reducedMotion: row.reduced_motion };
}

export async function savePreferences(db: SupabaseClient, id: string, prefs: Preferences) {
  checked(await db.from('player_preferences').upsert({ user_id: id, sound: prefs.sound, reduced_motion: prefs.reducedMotion }));
}

function matchPage(db: SupabaseClient, userId: string, from: number, size: number) {
  return db.from('player_matches').select(matchFields).eq('user_id', userId).order('completed_at', { ascending: false })
    .order('id', { ascending: false }).range(from, from + size - 1);
}

function guestPage(db: SupabaseClient, id: string) {
  return db.from('guest_history').select(guestFields).eq('user_id', id).order('played_at', { ascending: false }).limit(100);
}

function guestRows(rows: { id: string; played_at: string; score: number; correct: number }[]): GuestMatch[] {
  return rows.map(({ id, played_at, score, correct }) => ({ id, playedAt: new Date(played_at).toISOString(), score, correct }));
}

export async function playerData(db: SupabaseClient, id: string, part: 'overview' | 'history', page: number): Promise<PlayerData> {
  if (part === 'history') {
    const size = 15;
    const [games, guest] = await Promise.all([matchPage(db, id, (page - 1) * size, size + 1), page === 1 ? guestPage(db, id) : null]);
    const rows = checked<Match[]>(games);
    return { totals: null, categories: [], achievements: [], matches: rows.slice(0, size),
      guest: guest ? guestRows(checked(guest)) : [], hasMore: rows.length > size };
  }
  const [totals, categories, achievements, games] = await Promise.all([
    db.from('player_totals').select('matches,eligible_matches,best,lifetime_score,correct,incorrect,xp,streak,longest_streak,last_play_day').eq('user_id', id).maybeSingle(),
    db.from('player_categories').select('category,correct,total').eq('user_id', id),
    db.from('player_achievements').select('key,earned_at').eq('user_id', id).order('earned_at', { ascending: false }),
    matchPage(db, id, 0, 8),
  ]);
  return { totals: checked<Totals | null>(totals), categories: checked<CategoryStat[]>(categories),
    achievements: checked<AchievementAward[]>(achievements), matches: checked<Match[]>(games), guest: [], hasMore: false };
}

export async function extendedAchievements(id: string) {
  return checked<ExtendedAchievements>(await database(true).rpc('account_extended_achievements', { p_user: id }));
}

function multiplayerPage(db: SupabaseClient, id: string, from: number, size: number) {
  return db.from('mp_player_results').select('room_id,completed_at,score,correct,rounds,place,xp').eq('user_id',id)
    .order('completed_at',{ascending:false}).order('room_id',{ascending:false}).range(from,from+size-1);
}

export async function multiplayerData(db: SupabaseClient, id: string) {
  const [stats,recent]=await Promise.all([
    db.from('mp_player_stats').select('matches,best,total_score,correct,rounds,xp').eq('user_id',id).maybeSingle(),
    multiplayerPage(db,id,0,8),
  ]);
  return {stats:checked<MultiplayerStats|null>(stats),matches:checked<MultiplayerResult[]>(recent)};
}

async function exportEnhanced(id: string) {
  const db = database(true);
  const { loadout, stats, achievements, usage } = checked<EnhancedOverview>(
    await db.rpc('enh_overview', { p_user: id }),
  );
  const matches = [];
  for (let from = 0;; from += 500) {
    const page = checked<object[]>(await db.from('enh_results')
      .select('room_id,kind,completed_at,score,correct,rounds,streak,usage,won,xp').eq('user_id', id)
      .order('completed_at', { ascending: false }).order('room_id', { ascending: false }).range(from, from + 499));
    matches.push(...page);
    if (page.length < 500) break;
  }
  return { loadout, stats, achievements, usage, matches };
}

async function exportProgression(id: string) {
  const db = database(true);
  async function rows(table: string, columns: string, keys: string[], official = false) {
    let query = db.from(table).select(columns).eq('user_id', id);
    if (official) query = query.eq('kind', 'official');
    for (const key of keys) query = query.order(key);
    const records: object[] = [];
    for (let from = 0;; from += 500) {
      const page = checked<object[]>(await query.range(from, from + 499));
      records.push(...page);
      if (page.length < 500) return records;
    }
  }

  const [seasons, rewards, missions, achievements, daily, cosmetics] = await Promise.all([
    rows('season_progress', 'season_id,xp,level', ['season_id']),
    rows('season_reward_grants', 'season_id,level,earned_at', ['season_id', 'level']),
    rows('mission_progress', 'duration,starts_on,key,progress,seen_modes,completed_at', ['starts_on', 'duration', 'key']),
    rows('seasonal_achievements', 'key,earned_at', ['key']),
    rows('daily_challenge_attempts', 'id,day,started_at,completed_at,score,correct,rounds', ['day', 'id'], true),
    cosmeticsExport(id),
  ]);
  return { seasons, rewards, missions, achievements, daily, cosmetics };
}

export async function exportPlayer(db: SupabaseClient, id: string) {
  const [profile, preferences, overview, guest, multiplayer, ranked, enhanced, progression] = await Promise.all([
    profileFor(db, id), preferencesFor(db, id), playerData(db, id, 'overview', 1), guestPage(db, id), multiplayerData(db,id), exportRanked(id),
    exportEnhanced(id), exportProgression(id),
  ]);
  const matches: Match[] = [];
  const pageSize = 500;
  for (let from = 0;; from += pageSize) {
    const page = checked<Match[]>(await matchPage(db, id, from, pageSize));
    matches.push(...page);
    if (page.length < pageSize) break;
  }
  const roomMatches: MultiplayerResult[]=[];
  for(let from=0;;from+=pageSize){
    const page=checked<MultiplayerResult[]>(await multiplayerPage(db,id,from,pageSize));
    roomMatches.push(...page);
    if(page.length<pageSize)break;
  }
  return { profile, preferences, matches, ranked, enhanced, progression, multiplayer:{stats:multiplayer.stats,matches:roomMatches}, totals: overview.totals, categories: overview.categories,
    achievements: overview.achievements, verifiedPlayDays: [...new Set(matches.filter(match => match.correct > 0)
      .map(match => new Date(match.completed_at).toISOString().slice(0, 10)))].sort(), importedGuestHistory: guestRows(checked(guest)) };
}

export type VerifiedMatch = ReturnType<typeof summarizeMatch> & { id: string; userId: string; completedAt: string; durationMs: number };

export async function recordVerifiedMatch(match: VerifiedMatch) {
  const result = await database(true).rpc('p7_record_classic', {
    p_user: match.userId, p_id: match.id, p_score: match.score, p_correct: match.correct, p_incorrect: match.incorrect,
    p_difficulty: match.difficulty, p_categories: match.category, p_completed_at: match.completedAt,
    p_duration_ms: match.durationMs, p_xp: match.xp, p_rare: match.rare, p_streak: match.bestStreak,
  });
  return checked<string[]>(result, 'Match persistence failed.');
}
