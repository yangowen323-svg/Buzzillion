import { describe, expect, it } from 'vitest';
import facts from '../data/wiki/expansion-facts.json';
import legacy from '../data/wiki/questions.v1.json';
import reviewed from '../data/wiki/reviewed-facts.json';
import release from '../data/wiki/release.v2.json';
import committed from '../data/wiki/questions.v2.json';
import { findAnswer } from '../lib/game/engine';
import { generateExpansion, validateRelease } from '../lib/wiki/expansion';
import { curatedKnowledge } from '../lib/wiki/normalize';

const knowledge = curatedKnowledge(reviewed);

describe('Phase 9 content release', () => {
  it('reproduces the approved bank and preserves every legacy game revision', () => {
    const generated = generateExpansion(facts, knowledge, legacy);
    expect(generated).toEqual(validateRelease(committed, release));
    expect(generated.questions).toHaveLength(500);
    const byId = new Map(generated.questions.map(question => [question.id, question]));
    for (const question of legacy.questions) {
      expect(byId.get(question.id)).toMatchObject(question);
    }
    expect(new Set(generated.questions.map(question => question.answerIds.join('|'))).size).toBe(500);
    expect(generated.questions.every(question => question.answers.length === question.answerProvenance.length)).toBe(true);
  });

  it('fails closed for absent approval or changed published answers', () => {
    expect(() => validateRelease(committed, undefined)).toThrow();
    const edited = structuredClone(committed);
    edited.questions[0].answers[0].weight = 50;
    expect(() => validateRelease(edited, release)).toThrow(/approved release/);
  });

  it('binds confirmed answer sets to their sources and restricts historical questions', () => {
    const bank = validateRelease(committed, release);
    const nectar = bank.questions.find(question => question.id === 'field-nectar-comforting')!;
    expect(nectar.answerIds).toEqual(['field:bamboo-field', 'field:dandelion-field', 'field:pine-tree-forest']);
    expect(findAnswer(nectar, 'Pine Tree')?.label).toBe('Pine Tree Forest');
    expect(findAnswer(nectar, 'Spider Field')).toBeUndefined();
    expect(nectar.answerProvenance.every(entry => entry.sources.some(source =>
      source.url === 'https://bssmeta.org/guides/planters'))).toBe(true);

    const history = bank.questions.find(question => question.id === 'quest-beesmas-2025-petal-cub')!;
    expect(history.quality).toMatchObject({ versionSensitivity: 'historical', rankedEligible: false, dailyEligible: false });
    expect(history.answers).toHaveLength(5);
  });

  it('rejects stale source evidence and preserves explicit future question revisions', () => {
    const outdated = generateExpansion({ ...facts, asOf: '2028-01-01' }, knowledge, legacy);
    expect(outdated.rejected).toContainEqual({ id: 'field-nectar-comforting', reason: 'outdated' });
    const revised = {
      ...facts,
      templates: facts.templates.map(template => template.id === 'field-nectar-comforting'
        ? { ...template, version: 2 } : template),
    };
    const generated = generateExpansion(revised, knowledge, legacy);
    expect(generated.questions.find(question => question.id === 'field-nectar-comforting')?.version).toBe(2);
    expect(() => validateRelease(generated, release)).toThrow(/approved release/);
  });

  it('rejects near-equivalent scopes even when their answer sets differ', () => {
    const rows = knowledge.entities.filter(entity => entity.kind === 'bee').slice(0, 10)
      .map((entity, index) => ({ id: entity.id, facts: index === 0 ? ['shared-clue', 'exception'] : ['shared-clue'] }));
    const template = {
      table: 'semantic-fixture', category: 'Bees', difficulty: 'Advanced', facts: ['shared-clue'],
    };
    const generated = generateExpansion({
      ...facts,
      tables: [{ id: 'semantic-fixture', sources: ['bee-catalog'], rows }],
      templates: [
        { ...template, id: 'semantic-fixture-one', prompt: 'Synthetic test prompt one.' },
        { ...template, id: 'semantic-fixture-two', prompt: 'Synthetic test prompt two.', exclude: ['exception'] },
      ],
    }, knowledge, legacy);
    expect(generated.rejected).toContainEqual({ id: 'semantic-fixture-two', reason: 'near-duplicate' });
  });
});
