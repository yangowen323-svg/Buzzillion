import 'server-only';
import { createHash, createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import { summarizeMatch } from '../account/progression';
import { ROUND_COUNT, startGame, stepGame, toPublicGame, type Game, type GameCommand } from '../game/engine';
import { normalizeAnswer, questionSchema, type Question, type QuestionFilters } from '../game/schema';
import { sampleQuestions, type QuestionRepository } from './question-repository';
import { loadSelectionQuestions } from './question-selection';
import type { database } from './supabase';

const classicIdleMs = 30 * 60_000;
const maxAge = 24 * 60 * 60_000;
const capacity = 2_000;
type Database = ReturnType<typeof database>;
type Access = { browser: string; userId: string | null };
type LocalSession = { game: Game; questions: readonly Question[]; touchedAt: number; startedAt: number; browser: string };
const runtime = globalThis as typeof globalThis & { buzzillionLocalClassic?: Map<string, LocalSession> };

function localSessions(): Map<string, LocalSession> {
  return runtime.buzzillionLocalClassic ??= new Map();
}

const loopback = new Set(['localhost', '127.0.0.1', '[::1]']);
export function localClassic(request: Request) {
  if (process.env.VERCEL || process.env.VERCEL_ENV || [process.env.SUPABASE_URL,
    process.env.SUPABASE_PUBLISHABLE_KEY, process.env.SUPABASE_SERVICE_ROLE_KEY].some(Boolean)) return false;
  try {
    const url = new URL(request.url);
    return loopback.has(url.hostname) && loopback.has(new URL(process.env.BUZZILLION_APP_ORIGIN ?? url).hostname);
  } catch {
    return false;
  }
}

const browserHash = (browser: string) => createHash('sha256').update(browser).digest('hex');
const browserSignature = (browser: string, secret: string) =>
  createHmac('sha256', secret).update('buzzillion:classic:browser:v1:' + browser).digest('hex');

export function signClassicBrowser(browser: string, secret?: string) {
  return secret ? browser + '.' + browserSignature(browser, secret) : browser;
}

export function readClassicBrowser(raw: string | undefined, secret?: string) {
  const [browser, signature, ...extra] = raw?.split('.') ?? [];
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(browser ?? '') || extra.length) return;
  if (!secret) return signature === undefined ? browser : undefined;
  if (!/^[0-9a-f]{64}$/.test(signature ?? '')) return;
  return timingSafeEqual(Buffer.from(signature, 'hex'), Buffer.from(browserSignature(browser, secret), 'hex'))
    ? browser : undefined;
}

async function rpc<T>(db: Database, name: string, args: object): Promise<T | null> {
  const { data, error } = await db.rpc(name, args);
  if (error) throw new Error('Classic session storage is unavailable.');
  return data as T | null;
}

type ClockedGame = { game: Game; serverNow: number };
type Snapshot = ClockedGame & { questions: Question[]; userId: string | null };

async function selectClassicQuestions(db: Database | null, filters: QuestionFilters, access: Access) {
  const now = Date.now();
  const recent = db ? rpc<string[]>(db, 'classic_recent_question_ids', {
    p_browser_hash: browserHash(access.browser), p_user: access.userId,
  }) : Promise.resolve([...localSessions().values()]
    .filter(session => session.browser === access.browser && now - session.touchedAt < classicIdleMs && now - session.startedAt < maxAge)
    .slice(-3).flatMap(session => session.questions.slice(0, session.game.index + 1).map(question => question.id)));
  const [questions, seen] = await Promise.all([loadSelectionQuestions(db, 'standard'), recent]);
  return questions.length >= ROUND_COUNT ? sampleQuestions(questions, ROUND_COUNT, filters, undefined, seen ?? []) : null;
}

export async function createClassicSession(
  db: Database | null, filters: QuestionFilters, access: Access, repository?: QuestionRepository,
) {
  const picked = repository ? await repository.sample(ROUND_COUNT, filters) : await selectClassicQuestions(db, filters, access);
  if (!picked) return null;
  const questions = picked.map(question => questionSchema.parse(question));
  const id = randomUUID();
  if (db) {
    const initial = await rpc<ClockedGame>(db, 'classic_session_start', {
      p_id: id, p_browser_hash: browserHash(access.browser), p_user: access.userId,
      p_questions: questions.map(question => ({
        ...question, answers: question.answers.map(answer => ({ ...answer, key: normalizeAnswer(answer.label) })),
      })),
    });
    return initial && toPublicGame(initial.game, questions, initial.serverNow);
  }
  const now = Date.now();
  const sessions = localSessions();
  for (const [id, session] of sessions) {
    if (now - session.touchedAt >= classicIdleMs || now - session.startedAt >= maxAge) sessions.delete(id);
  }
  if (sessions.size >= capacity) return null;
  const game = startGame(id, questions, now);
  sessions.set(id, { game, questions, browser: access.browser, touchedAt: now, startedAt: now });
  return toPublicGame(game, questions, now);
}

export async function updateClassicSession(db: Database | null, id: string, browser: string, revision: number, command: GameCommand) {
  if (!db) {
    const now = Date.now();
    const sessions = localSessions();
    const session = sessions.get(id);
    if (!session || session.browser !== browser) return null;
    if (now - session.touchedAt >= classicIdleMs || now - session.startedAt >= maxAge) {
      sessions.delete(id);
      return null;
    }
    if (session.game.revision === revision) session.game = stepGame(session.game, session.questions, command, now);
    session.touchedAt = now;
    return { view: toPublicGame(session.game, session.questions, now), userId: null };
  }

  const key = { p_id: id, p_browser_hash: browserHash(browser) };
  const snapshot = await rpc<Snapshot>(db, 'classic_session_load', key);
  if (!snapshot) return null;
  const proposal = snapshot.game.revision === revision
    ? stepGame(snapshot.game, snapshot.questions, command, snapshot.serverNow)
    : snapshot.game;
  const changed = proposal !== snapshot.game;
  const progress = await rpc<ClockedGame>(db, 'classic_session_apply', {
    ...key, p_revision: revision, p_game: changed ? proposal : null,
    p_completed_at: changed && proposal.phase === 'results' ? new Date(snapshot.serverNow).toISOString() : null,
  });
  return progress && { view: toPublicGame(progress.game, snapshot.questions, progress.serverNow), userId: snapshot.userId };
}

export function saveClassicSession(db: Database, id: string, browser: string, userId: string, view: ReturnType<typeof toPublicGame>) {
  return rpc<string[]>(db, 'classic_session_save', {
    p_id: id, p_browser_hash: browserHash(browser), p_user: userId, p_summary: summarizeMatch(view.rounds),
  });
}
