import { expect, test } from 'vitest';
import { ROUND_MS } from '../lib/game/engine';
import type { Question } from '../lib/game/schema';
import { advance, canActivate, createMatch, matchScore, type Match } from '../standalone/game';
import { completed, emptyProgress } from '../standalone/progress';

const cards: Question[] = Array.from({ length: 12 }, (_, index) => ({
  id: 'sample-' + index, prompt: 'Sample ' + index, category: 'Bees', difficulty: 'Beginner',
  answers: [{ label: 'Café Bee', aliases: ['Cafe'], weight: 10 }, { label: 'Honey', aliases: [], weight: 80 }],
  source: { url: 'https://example.com/reference', verifiedOn: '2026-11-29' }, rarity: 'provisional',
}));
const launch = (mode: 'Classic' | 'Enhanced') =>
  createMatch(mode, cards, ['haste', 'shield', 'conversion'], 100, '00000000-0000-4000-8000-000000000001');

test('Classic locks expired rounds and accepts normalized aliases before deadline', () => {
  const game = launch('Classic');
  expect(new Set(game.cards.map(card => card.id)).size).toBe(7);
  const wrong = advance(game, { type: 'answer', text: '?' }, 100);
  expect(wrong).toBe(game);
  const correct = advance(game, { type: 'answer', text: 'CAFE' }, 101);
  expect(correct.rounds[0]).toMatchObject({ outcome: 'correct', answer: 'Café Bee', rarity: 91 });
  const late = advance(game, { type: 'answer', text: 'CAFE' }, 100 + ROUND_MS);
  expect(late.rounds[0]).toMatchObject({ outcome: 'timeout', rarity: 0 });
});

test('Enhanced enforces one activation per round, cooldown and final Conversion', () => {
  let game = launch('Enhanced');
  const now = 101;
  expect(game.cards).toHaveLength(10);
  game = advance(game, { type: 'ability', ability: 'haste' }, now);
  expect(game).toMatchObject({ energy: 1, deadline: 30_100 });
  expect(canActivate(game, 'shield', now)).toBe(false);
  game = advance(game, { type: 'answer', text: 'Cafe' }, now);
  expect(game).toMatchObject({ energy: 3, streak: 1 });
  game = advance(game, { type: 'next' }, now);
  expect(canActivate(game, 'haste', now)).toBe(false);
  game = advance(game, { type: 'ability', ability: 'shield' }, now);
  game = advance(game, { type: 'skip' }, now);
  expect(game.streak).toBe(0);
  expect(game.rounds[1]).toMatchObject({ outcome: 'skipped', bonus: 20 });

  while (game.index < 9) {
    game = advance(game, { type: 'next' }, now);
    game = advance(game, { type: 'answer', text: 'Cafe' }, now);
  }
  const base = matchScore(game);
  const converted = advance(game, { type: 'ability', ability: 'conversion' }, now);
  expect(converted.energy).toBe(0);
  expect(matchScore(converted)).toBe(base + (game.energy - 1) * 2);
  expect(advance(converted, { type: 'ability', ability: 'conversion' }, now)).toBe(converted);
});

test('only completed matches earn local XP, once per recorded run', () => {
  let game: Match = launch('Classic');
  expect(completed(emptyProgress, game)).toBe(emptyProgress);
  for (const card of game.cards) {
    game = advance(game, { type: 'answer', text: card.answers[0].label }, 101);
    game = advance(game, { type: 'next' }, 101);
  }
  const progress = completed(emptyProgress, game);
  expect(progress).toMatchObject({ xp: 83, Classic: { played: 1, best: 637 }, Enhanced: { played: 0, best: 0 } });
  expect(completed(progress, game)).toBe(progress);
});
