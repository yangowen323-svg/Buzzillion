import 'server-only';
import { dailyRounds, type DailyAttempt, type DailyOverview } from '../daily/contracts';
import { generateDailyDeck, generateDailyPractice } from './daily-questions';
import { loadSelectionQuestions } from './question-selection';
import { config, database } from './supabase';
import { loadBank } from './wiki-bank';

export const dailyOffline = 'Daily Challenge needs a configured Supabase project and a server-side challenge seed. You can still play Classic.';

function challengeSeed() {
  const seed = process.env.DAILY_CHALLENGE_SEED;
  return seed && seed.trim().length >= 32 ? seed : null;
}

export function dailyEnabled() {
  return !!config() && !!challengeSeed();
}

export class DailyRollover extends Error {}
export class DailyQuestionsUnavailable extends Error {}
const bankOffline = 'Daily Challenge needs a current reviewed Wiki question bank. You can still play Classic.';

type DailyError = 'rollover' | 'invalid' | 'sign_in' | 'profile' | 'official_first' | 'missing' | 'deck';
type Service = ReturnType<typeof database>;
type Packet = { attempt: DailyAttempt } | { error: DailyError };

export async function dailyRpc<T>(db: Service, name: string, args?: object): Promise<T> {
  const { data, error } = await db.rpc(name, args);
  if (error || data == null) throw new Error('Daily Challenge storage is unavailable.');
  return data as T;
}

export async function installDaily(db: Service, intendedDay?: string) {
  const day = await dailyRpc<string>(db, 'daily_challenge_clock');
  if (intendedDay && day !== intendedDay) throw new DailyRollover();
  if (!await dailyRpc<boolean>(db, 'daily_challenge_day_exists', { p_day: day })) {
    const seed = challengeSeed();
    if (!seed) throw new Error('Daily Challenge seed is unavailable.');
    const questions = await loadSelectionQuestions(db, 'daily');
    if (questions.length < dailyRounds * 2) throw new DailyQuestionsUnavailable(bankOffline);
    const recent = await dailyRpc<string[]>(db, 'daily_recent_question_ids', { p_day: day });
    const deck = generateDailyDeck(questions, day, seed, recent);
    if (!await dailyRpc<boolean>(db, 'daily_challenge_install', { p_day: day, p_deck: deck })) throw new DailyRollover();
  }
  return day;
}

export async function dailyOverview(db: Service, user: string | null, guest: string | null) {
  for (let retry = 0; retry < 2; retry++) {
    try {
      const day = await installDaily(db);
      const result = await dailyRpc<DailyOverview | { error: DailyError }>(db, 'daily_challenge_overview', {
        p_user: user, p_guest: guest, p_day: day,
      });
      if ('error' in result) throw new DailyRollover();
      return result;
    } catch (error) {
      if (!(error instanceof DailyRollover) || retry) throw error;
    }
  }
  throw new DailyRollover();
}

export async function dailyPracticeDeck(db: Service, day: string) {
  const [exclusions, questions] = await Promise.all([
    dailyRpc<string[]>(db, 'daily_challenge_practice_exclusions', { p_day: day }),
    loadSelectionQuestions(db, 'practice'),
  ]);
  const deck = generateDailyPractice(questions, exclusions);
  if (!deck) throw new DailyQuestionsUnavailable('Practice needs seven available questions outside today’s official deck.');
  return deck;
}

export type DailyValidation = {
  status: 'valid' | 'unavailable'; source: 'wiki' | 'seed' | null; rounds: number; stored: boolean;
};

export async function validateDailyChallenge(): Promise<DailyValidation> {
  const seed = challengeSeed();
  if (!config() || !seed) return { status: 'unavailable', source: null, rounds: 0, stored: false };
  try {
    const db = database(true);
    const day = await dailyRpc<string>(db, 'daily_challenge_clock');
    const stored = await dailyRpc<boolean>(db, 'daily_challenge_day_exists', { p_day: day });
    if (stored) {
      const ids = await dailyRpc<string[]>(db, 'daily_challenge_practice_exclusions', { p_day: day });
      return { status: new Set(ids).size === dailyRounds ? 'valid' : 'unavailable', source: 'wiki', rounds: ids.length, stored };
    }
    const bank = await loadBank();
    const questions = await loadSelectionQuestions(db, 'daily', bank);
    if (questions.length < dailyRounds * 2) {
      return { status: 'unavailable', source: bank.source, rounds: 0, stored };
    }
    const recent = await dailyRpc<string[]>(db, 'daily_recent_question_ids', { p_day: day });
    const deck = generateDailyDeck(questions, day, seed, recent);
    return { status: 'valid', source: bank.source, rounds: deck.length, stored };
  } catch {
    return { status: 'unavailable', source: null, rounds: 0, stored: false };
  }
}

export type { Packet as DailyPacket };
