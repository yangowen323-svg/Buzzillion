import { describe, expect, it } from 'vitest';
import { roomCode, roomSettings } from '../lib/multiplayer/contracts';
import { privateDeck } from '../lib/multiplayer/deck';
import { seedQuestions } from '../lib/server/questions';

describe('private rooms', () => {
  it('normalizes valid codes and rejects unsafe settings', () => {
    expect(roomCode.parse(' abcd23 ')).toBe('ABCD23');
    expect(roomCode.safeParse('ABC001').success).toBe(false);
    expect(
      roomSettings.safeParse({ rounds: 5, seconds: 15, maxPlayers: 13, guests: true, filters: {} }).success,
    ).toBe(false);
  });
  it('collapses aliases to one canonical index and separates the public prompt', () => {
    const [question] = privateDeck([
      {
        ...seedQuestions[0],
        answers: [
          { label: 'Bumble Bee', aliases: ['Bumble'], weight: 40 },
          { label: 'Basic Bee', aliases: [], weight: 66 },
        ],
      },
    ]);
    expect(question.lookup.bumble).toBe(question.lookup.bumblebee);
    expect(question.prompt).not.toHaveProperty('lookup');
    expect(question.prompt).not.toHaveProperty('answers');
  });
});
