import { abilityIds, betaBalance, loadoutSchema, type Ability, type Loadout } from '../lib/enhanced/contracts';
import { findAnswer, pointsForWeight, ROUND_COUNT, ROUND_MS } from '../lib/game/engine';
import type { Question } from '../lib/game/schema';

export const roundCounts = { Classic: ROUND_COUNT, Enhanced: 10 } as const;
export type Mode = keyof typeof roundCounts;
export type Round = {
  outcome: 'correct' | 'timeout' | 'skipped';
  answer?: string;
  rarity: number;
  bonus: number;
  streak: number;
};
export type Match = {
  id: string;
  mode: Mode;
  loadout: Loadout;
  cards: Question[];
  index: number;
  phase: 'question' | 'reveal' | 'results';
  deadline: number;
  energy: number;
  streak: number;
  used?: Ability;
  hint?: string;
  lastUsed: Partial<Record<Ability, number>>;
  conversion?: number;
  rounds: Round[];
};
export type Command = { type: 'answer'; text: string } | { type: 'ability'; ability: Ability }
  | { type: 'next' | 'skip' | 'tick' };

export function draw(bank: readonly Question[], count: number) {
  if (bank.length < count) throw new Error('The question bank is incomplete.');
  const remaining = [...bank];
  for (let index = remaining.length - 1; index > 0; index--) {
    const other = Math.floor(Math.random() * (index + 1));
    [remaining[index], remaining[other]] = [remaining[other], remaining[index]];
  }
  return remaining.slice(0, count);
}

export function createMatch(mode: Mode, bank: readonly Question[], loadout: Loadout, now: number, id = crypto.randomUUID()): Match {
  return {
    id, mode, loadout: loadoutSchema.parse(loadout), cards: draw(bank, roundCounts[mode]), index: 0,
    phase: 'question', deadline: now + ROUND_MS, energy: mode === 'Enhanced' ? betaBalance.start_energy : 0,
    streak: 0, lastUsed: {}, rounds: [],
  };
}

export function rarityPoints(mode: Mode, weight: number) {
  return mode === 'Classic' ? pointsForWeight(weight) : 40 + Math.floor(20 * (101 - weight) / 100);
}

export const roundPoints = (round: Round) => round.rarity + round.bonus + round.streak;
export const matchScore = (match: Match) => match.rounds.reduce((score, round) => score + roundPoints(round), match.conversion ?? 0);

export function canActivate(match: Match, ability: Ability, now: number) {
  if (match.mode !== 'Enhanced' || !abilityIds.includes(ability) || !match.loadout.includes(ability)) return false;
  const rule = betaBalance.abilities[ability];
  if (match.energy < rule.cost) return false;
  if (ability === 'conversion') {
    return match.phase === 'reveal' && match.index === match.cards.length - 1 && match.conversion === undefined;
  }
  return match.phase === 'question' && now < match.deadline && !match.used
    && match.index - (match.lastUsed[ability] ?? -10) > rule.cooldown;
}

function activate(match: Match, ability: Ability, now: number): Match {
  if (!canActivate(match, ability, now)) return match;
  const { cost, power } = betaBalance.abilities[ability];
  const energy = match.energy - cost;
  if (ability === 'conversion') return { ...match, energy: 0, conversion: energy * power };
  const answers = match.cards[match.index].answers;
  const hint = ability === 'inspire' ? Array.from(answers[Math.floor(Math.random() * answers.length)].label)[0].toUpperCase() : undefined;
  return {
    ...match, energy, used: ability, hint, lastUsed: { ...match.lastUsed, [ability]: match.index },
    deadline: match.deadline + (ability === 'haste' ? power * 1000 : 0),
  };
}

function settle(match: Match, outcome: Round['outcome'], answer?: Question['answers'][number]): Match {
  const rarity = answer ? rarityPoints(match.mode, answer.weight) : 0;
  let bonus = 0;
  let streak = 0;
  let energy = match.energy;
  if (match.mode === 'Enhanced') {
    if (answer) {
      energy = Math.min(betaBalance.capacity, energy + betaBalance.correct_energy +
        (answer.weight <= betaBalance.rare_weight ? betaBalance.rare_energy : 0));
      streak = Math.min(betaBalance.streak_cap, match.streak * betaBalance.streak_step);
      if (match.used === 'focus') bonus = Math.floor(rarity * betaBalance.abilities.focus.power / 100);
      if (match.used === 'mark') bonus = Math.floor(Math.max(0, rarity - 40) * betaBalance.abilities.mark.power / 100);
    } else if (match.used === 'shield') bonus = betaBalance.abilities.shield.power;
  }
  return {
    ...match, phase: 'reveal', energy, streak: answer ? match.streak + 1 : 0,
    rounds: [...match.rounds, { outcome, answer: answer?.label, rarity, bonus, streak }],
  };
}

export function advance(match: Match, command: Command, now: number): Match {
  if (match.phase === 'results') return match;
  if (match.phase === 'reveal') {
    if (command.type === 'ability') return activate(match, command.ability, now);
    if (command.type !== 'next') return match;
    if (match.index === match.cards.length - 1) return { ...match, phase: 'results' };
    return {
      ...match, phase: 'question', index: match.index + 1, deadline: now + ROUND_MS, used: undefined, hint: undefined,
    };
  }
  if (now >= match.deadline) return settle(match, 'timeout');
  if (command.type === 'ability') return activate(match, command.ability, now);
  if (command.type === 'skip') return settle(match, 'skipped');
  if (command.type !== 'answer') return match;
  const answer = findAnswer(match.cards[match.index], command.text);
  return answer ? settle(match, 'correct', answer) : match;
}
