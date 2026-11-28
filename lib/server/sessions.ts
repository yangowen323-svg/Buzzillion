import 'server-only';
import { randomUUID } from 'node:crypto';
import type { Question, QuestionFilters } from '../game/schema';
import { ROUND_COUNT, startGame, stepGame, toPublicGame, type Game, type GameCommand } from '../game/engine';
import { Completion } from '../account/completion';
import { summarizeMatch } from '../account/progression';
import { classicQuestionRepository } from './wiki-bank';
import type { QuestionRepository } from './question-repository';
import type { VerifiedMatch } from './players';

type Access = { browser: string; userId: string | null };
type Session = {
  game: Game; questions: readonly Question[]; touchedAt: number; startedAt: number; access: Access;
  completion: Completion; result?: VerifiedMatch;
};
const lifetime = 30 * 60_000;
const maxAge = 24 * 60 * 60_000;
const capacity = 2_000;
const runtime = globalThis as typeof globalThis & { buzzillionAccountSessions?: Map<string, Session> };
const sessions = runtime.buzzillionAccountSessions ??= new Map<string, Session>();

export async function createClassicSession(filters: QuestionFilters, access: Access, repository: QuestionRepository = classicQuestionRepository) {
  const questions = await repository.sample(ROUND_COUNT, filters);
  const now = Date.now();
  for (const [id, session] of sessions) if (now - session.touchedAt >= lifetime || now - session.startedAt >= maxAge) sessions.delete(id);
  if (sessions.size >= capacity) return null;
  const game = startGame(randomUUID(), questions, now);
  sessions.set(game.id, { game, questions, access, touchedAt: now, startedAt: now, completion: new Completion() });
  return toPublicGame(game, questions, now);
}

export function updateClassicSession(id: string, browser: string, revision: number, command: GameCommand) {
  const now = Date.now();
  const session = sessions.get(id);
  if (!session || session.access.browser !== browser) return null;
  if (now - session.touchedAt >= lifetime || now - session.startedAt >= maxAge) {
    sessions.delete(id);
    return null;
  }
  if (session.game.revision === revision) session.game = stepGame(session.game, session.questions, command, now);
  session.touchedAt = now;
  const view = toPublicGame(session.game, session.questions, now);
  if (view.phase === 'results' && session.access.userId && !session.result) {
    session.result = { ...summarizeMatch(view.rounds), id, userId: session.access.userId,
      completedAt: new Date(now).toISOString(), durationMs: Math.max(0, now - session.startedAt) };
  }
  return { view, result: session.result, completion: session.completion };
}
