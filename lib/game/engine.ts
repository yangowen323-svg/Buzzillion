import { normalizeAnswer, type PublicQuestion, type Question } from './schema';

export const ROUND_COUNT = 7;
export const ROUND_MS = 25_000;
export type GameCommand = { type: 'submit'; answer: string } | { type: 'next' | 'timeout' | 'skip' };
type Outcome = 'correct' | 'timeout' | 'skipped';
type Round = { outcome: Outcome; points: number; attempts: number; answer?: string };
type RevealedRound = Round & {
  question: PublicQuestion;
  answers: { label: string; points: number }[];
  source: Question['source'];
};
export type Game = {
  id: string; index: number; deadline: number; phase: 'question' | 'reveal' | 'results';
  attempts: number; rounds: Round[]; revision: number;
};
export type PublicGame = Omit<Game, 'rounds'> & {
  question: PublicQuestion;
  rounds: RevealedRound[];
  serverNow: number;
  score: number;
  feedbackContext?: string;
};

export const pointsForWeight = (weight: number) => Math.max(1, Math.min(100, 101 - Math.round(weight)));
export const remainingSeconds = (deadline: number, now: number) => Math.max(0, Math.ceil((deadline - now) / 1000));

export function findAnswer(question: Question, input: string) {
  const key = normalizeAnswer(input);
  return key ? question.answers.find(answer => [answer.label, ...answer.aliases].some(value => normalizeAnswer(value) === key)) : undefined;
}

export function startGame(id: string, questions: readonly Question[], now: number): Game {
  if (questions.length !== ROUND_COUNT) throw new Error('Classic requires seven questions.');
  return { id, index: 0, deadline: now + ROUND_MS, phase: 'question', attempts: 0, rounds: [], revision: 0 };
}

function reveal(game: Game, round: Round): Game {
  return { ...game, phase: 'reveal', rounds: [...game.rounds, round], revision: game.revision + 1 };
}

export function stepGame(game: Game, questions: readonly Question[], command: GameCommand, now: number): Game {
  if (game.phase === 'results') return game;
  if (game.phase === 'reveal') {
    if (command.type !== 'next') return game;
    if (game.index === ROUND_COUNT - 1) return { ...game, phase: 'results', revision: game.revision + 1 };
    return { ...game, index: game.index + 1, phase: 'question', attempts: 0, deadline: now + ROUND_MS, revision: game.revision + 1 };
  }
  if (now >= game.deadline) return reveal(game, { outcome: 'timeout', points: 0, attempts: game.attempts });
  if (command.type === 'skip') return reveal(game, { outcome: 'skipped', points: 0, attempts: game.attempts });
  if (command.type !== 'submit' || !command.answer.trim()) return game;
  const attempts = game.attempts + 1;
  const answer = findAnswer(questions[game.index], command.answer);
  if (!answer) return { ...game, attempts, revision: game.revision + 1 };
  return reveal(game, { outcome: 'correct', answer: answer.label, points: pointsForWeight(answer.weight), attempts });
}

function publicQuestion({ id, prompt, category, difficulty }: Question): PublicQuestion {
  return { id, prompt, category, difficulty };
}

export function toPublicGame(game: Game, questions: readonly Question[], serverNow: number): PublicGame {
  return {
    ...game,
    serverNow,
    score: game.rounds.reduce((total, round) => total + round.points, 0),
    question: publicQuestion(questions[game.index]),
    rounds: game.rounds.map((round, index) => ({
      ...round,
      question: publicQuestion(questions[index]),
      answers: questions[index].answers.map(({ label, weight }) => ({ label, points: pointsForWeight(weight) })),
      source: questions[index].source,
    })),
  };
}
