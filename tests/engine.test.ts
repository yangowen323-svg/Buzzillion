import { describe, expect, it } from 'vitest';
import { findAnswer, pointsForWeight, remainingSeconds, startGame, stepGame, toPublicGame } from '../lib/game/engine';
import { seedQuestions } from '../lib/server/questions';

const questions = seedQuestions.slice(0, 7);
const question = questions[0];

describe('Classic engine', () => {
  it('normalizes case, punctuation and explicit aliases', () => {
    expect(findAnswer(question, '  BUMBLE-BEE  ')?.label).toBe('Bumble Bee');
    expect(findAnswer(question, 'bumblebee')?.label).toBe('Bumble Bee');
    expect(findAnswer(question, 'bumblxx')).toBeUndefined();
  });

  it('maps common and rare weights to bounded points', () => {
    expect([1, 25, 50, 100].map(pointsForWeight)).toEqual([100, 76, 51, 1]);
    const game = startGame('game', questions, 0);
    expect(stepGame(game, questions, { type: 'submit', answer: 'Bumble Bee' }, 0).rounds[0].points).toBe(pointsForWeight(question.answers[0].weight));
  });

  it('ceil-rounds the clock and times out at the exact deadline', () => {
    expect([0, 1, 24999, 25000, 99999].map(now => remainingSeconds(25000, now))).toEqual([25, 25, 1, 0, 0]);
    const game = startGame('game', questions, 0);
    const result = stepGame(game, questions, { type: 'submit', answer: 'bumblebee' }, 25000);
    expect(result.rounds[0]).toMatchObject({ outcome: 'timeout', points: 0 });
  });

  it('allows multiple failed guesses without resetting the deadline', () => {
    const game = startGame('game', questions, 0);
    const wrong = stepGame(game, questions, { type: 'submit', answer: 'wrong' }, 2000);
    const twice = stepGame(wrong, questions, { type: 'submit', answer: 'wrong again' }, 3000);
    expect(twice).toMatchObject({ phase: 'question', deadline: 25000, attempts: 2, rounds: [] });
    const solved = stepGame(twice, questions, { type: 'submit', answer: 'bumblebee' }, 4000);
    expect(solved.rounds[0]).toMatchObject({ outcome: 'correct', attempts: 3 });
    expect(stepGame(solved, questions, { type: 'submit', answer: 'bumblebee' }, 5000)).toBe(solved);
  });

  it('completes exactly seven rounds and opens each new timer on advance', () => {
    let game = startGame('game', questions, 0);
    expect(stepGame(game, questions, { type: 'next' }, 100)).toBe(game);
    for (let i = 0; i < 7; i++) {
      game = stepGame(game, questions, { type: 'skip' }, 1000 * i);
      expect(game.phase).toBe('reveal');
      game = stepGame(game, questions, { type: 'next' }, 1000 * i + 100);
      if (i < 6) expect(game.deadline).toBe(1000 * i + 25100);
    }
    expect(game).toMatchObject({ phase: 'results', index: 6 });
    expect(game.rounds).toHaveLength(7);
  });

  it('withholds answer data until a round ends', () => {
    const game = startGame('game', questions, 0);
    const view = toPublicGame(game, questions, 0);
    expect(view.question).toEqual({ id: question.id, prompt: question.prompt, category: question.category, difficulty: question.difficulty });
    expect(JSON.stringify(view)).not.toContain('Bumble Bee');
    const revealed = stepGame(game, questions, { type: 'skip' }, 1000);
    expect(toPublicGame(revealed, questions, 1000).rounds[0].answers[0].label).toBe('Bumble Bee');
  });

  it('ignores early timeout requests and gives expiry precedence over a skip', () => {
    const game = startGame('game', questions, 0);
    expect(stepGame(game, questions, { type: 'timeout' }, 24999)).toBe(game);
    expect(stepGame(game, questions, { type: 'skip' }, 25000).rounds[0].outcome).toBe('timeout');
  });
});

describe('Seed bank', () => {
  it('covers every requested category and keeps upgrade tokens distinct', () => {
    expect(new Set(seedQuestions.map(question => question.category)).size).toBe(10);
    const bombs = seedQuestions.find(question => question.id === 'ability-bombs')!;
    expect(findAnswer(bombs, 'blue bomb')?.label).toBe('Blue Bomb');
    expect(findAnswer(bombs, 'blue bomb +')?.label).toBe('Blue Bomb+');
    expect(findAnswer(bombs, 'blue bomb plus')?.label).toBe('Blue Bomb+');
  });
});
