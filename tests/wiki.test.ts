import { describe, it, expect } from 'vitest';
import { generateQuestions, validateSnapshot } from '../lib/wiki/generate';
import { curatedKnowledge } from '../lib/wiki/normalize';
import reviewed from '../data/wiki/reviewed-facts.json';
import { findAnswer } from '../lib/game/engine';
import { chooseBank, sampleQuestions } from '../lib/server/question-repository';

const knowledge = () => curatedKnowledge(reviewed);

describe('versioned wiki questions', () => {
  it('produces the same audited snapshot from the same data', () => {
    const first = generateQuestions(knowledge());
    expect(first).toEqual(generateQuestions(knowledge()));
    expect(first.questions.length).toBeGreaterThan(30);
    expect(validateSnapshot(first, knowledge())).toEqual(first);
  });

  it('validates each accepted answer and a spelling variation', () => {
    const snapshot = generateQuestions(knowledge());
    const question = snapshot.questions.find(entry => entry.id === 'bee-rarity-rare')!;
    expect(question.provenance.length).toBeGreaterThan(0);
    expect(findAnswer(question, 'BuMbLe-BeE')?.label).toBe('Bumble Bee');
    expect(findAnswer(question, 'Vicious Bee')).toBeUndefined();
  });

  it('rejects changes to the published answers', () => {
    const snapshot = generateQuestions(knowledge());
    snapshot.questions[0].answers.pop();
    expect(() => validateSnapshot(snapshot, knowledge())).toThrow();
  });

  it('falls back without a snapshot and samples seven unique questions', () => {
    const bank = chooseBank(undefined);
    expect(bank.source).toBe('seed');
    const selected = sampleQuestions(bank.questions, 7, {}, () => 0);
    expect(new Set(selected.map(question => question.id)).size).toBe(7);
  });
});

it('rejects dangling relations and normalizes equivalent aliases', () => {
  const raw = structuredClone(reviewed);
  const bee = raw.entities.find(entity => entity.id === 'bee:bumble-bee')!;
  bee.aliases = ['Bumble Bee', 'bumble-bee', '  bumble  ', 'Bumble'];
  const normalized = curatedKnowledge(raw).entities.find(entity => entity.id === bee.id)!;
  expect(normalized.aliases).toEqual(['bumble']);
  bee.abilities = ['ability:missing'];
  expect(() => curatedKnowledge(raw)).toThrow(/Invalid ability reference/);
});

it('suppresses equivalent answer sets and insufficient groups', () => {
  const snapshot = generateQuestions(knowledge());
  const answers = snapshot.questions.map(question => question.answerIds.join('|'));
  expect(new Set(answers).size).toBe(answers.length);
  expect(snapshot.rejected).toContainEqual({ id: 'mechanic-8h-rematch', reason: 'duplicate' });
  expect(snapshot.rejected).toContainEqual({ id: 'bee-rarity-common', reason: 'insufficient-variety' });
});

it('rejects stale evidence, incomplete scopes and alias collisions', () => {
  const old = knowledge();
  old.asOf = '2028-01-01';
  expect(generateQuestions(old).rejected).toContainEqual({ id: 'bee-rarity-rare', reason: 'outdated' });
  const incomplete = knowledge();
  incomplete.complete = incomplete.complete.filter(value => value !== 'bee-roster');
  expect(generateQuestions(incomplete).rejected).toContainEqual({ id: 'bee-rarity-rare', reason: 'incomplete-coverage' });
  const ambiguous = knowledge();
  ambiguous.entities.find(entity => entity.id === 'bee:bumble-bee')!.aliases.push('Rad Bee');
  expect(generateQuestions(ambiguous).rejected).toContainEqual({ id: 'bee-rarity-rare', reason: 'ambiguous-answers' });
});

it('prefers filtered questions and balances the default draw across categories', () => {
  const wiki = chooseBank(generateQuestions(knowledge()));
  expect(wiki.source).toBe('wiki');
  expect(chooseBank(generateQuestions(knowledge()), Date.parse('2028-01-01')).source).toBe('seed');
  expect(chooseBank({ version: 42 }).source).toBe('seed');
  const filtered = sampleQuestions(wiki.questions, 7, { category: 'Bees', difficulty: 'Advanced' }, () => 0);
  expect(filtered).toHaveLength(7);
  expect(filtered.every(q => q.category === 'Bees' && q.difficulty === 'Advanced')).toBe(true);
  const balanced = sampleQuestions(wiki.questions, 7, {}, () => 0);
  expect(new Set(balanced.map(q => q.category)).size).toBe(7);
});

it('applies independently checked numeric and ingredient constraints', () => {
  const questions = generateQuestions(knowledge()).questions;
  const stars = questions.find(q => q.id === 'amulet-star-20')!;
  expect(stars.answers.map(answer => answer.label)).toEqual(['Diamond Star Amulet', 'Gold Star Amulet', 'Supreme Star Amulet']);
  const petal = questions.find(q => q.id === 'equipment-recipe-petal-wand')!;
  expect(petal.answers.map(answer => answer.label)).toEqual(['Enzymes', 'Glitter', 'Spirit Petal', 'Star Jelly']);
  expect(findAnswer(petal, 'Star Jellies')?.label).toBe('Star Jelly');
  expect(findAnswer(petal, 'Glue')).toBeUndefined();
});
