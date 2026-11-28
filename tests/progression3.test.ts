import { describe, expect, it } from 'vitest';
import { calculateXp, levelForXp, summarizeMatch, classification } from '../lib/account/progression';
import { usernameSchema } from '../lib/account/contracts';

describe('verified progression', () => {
  it('awards zero for untallied performance and rewards harder correct answers', () => {
    expect(calculateXp([], 0)).toBe(0);
    expect(calculateXp(['Endgame'], 100)).toBeGreaterThan(calculateXp(['Beginner'], 100));
    expect(calculateXp(['Beginner'], 200)).toBeGreaterThan(calculateXp(['Beginner'], 100));
  });
  it('levels at exact thresholds and handles very large totals', () => {
    expect(levelForXp(0).title).toBe('Rookie Beekeeper');
    expect(levelForXp(99).level).toBe(1);
    expect(levelForXp(100).level).toBe(2);
    expect(levelForXp(20_999).title).toBe('Hive Expert');
    expect(levelForXp(21_000).title).toBe('Master Beekeeper');
  });
  it('classifies dated streaks and validates normalized handles', () => {
    expect(classification('2026-11-27', '2026-11-28')).toBe(true);
    expect(classification('2026-11-26', '2026-11-28')).toBe(false);
    expect(usernameSchema.parse('  Hive_123  ')).toBe('hive_123');
    expect(usernameSchema.safeParse('bad name').success).toBe(false);
  });
  it('totals only resolved rounds and records category attempts', () => {
    const rounds = [
      ...Array.from({ length: 6 }, () => ({ question: { category: 'Bees', difficulty: 'Expert' } as const, outcome: 'correct' as const, points: 80 })),
      { question: { category: 'Fields', difficulty: 'Easy' } as const, outcome: 'timeout' as const, points: 0 },
    ];
    expect(summarizeMatch(rounds)).toMatchObject({
      score: 480, correct: 6, incorrect: 1, difficulty: 'Mixed',
      category: { Bees: { correct: 6, total: 6 }, Fields: { correct: 0, total: 1 } },
    });
    expect(() => summarizeMatch(rounds.slice(1))).toThrow();
  });
});

it('coalesces simultaneous completion writes and retries transient failures', async () => {
  const { Completion } = await import('../lib/account/completion');
  const gate = new Completion();
  let attempts = 0;
  const write = async () => { if (++attempts === 1) throw new Error('Offline'); };
  expect(await Promise.all([gate.commit(write), gate.commit(write)])).toEqual(['pending','pending']);
  expect(await Promise.all([gate.commit(write), gate.commit(write), gate.commit(write)])).toEqual(['saved','saved','saved']);
  expect(await gate.commit(write)).toBe('saved');
  expect(attempts).toBe(2);
});
