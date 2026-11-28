import { readFile } from 'node:fs/promises';
import { expect, it } from 'vitest';
import { chooseBank, sampleQuestions } from '../lib/server/question-repository';
import { privateDeck } from '../lib/multiplayer/deck';

it('draws distinct seven-question public decks across categories and difficulty bands',async()=>{
  const snapshot=JSON.parse(await readFile('data/wiki/questions.v1.json','utf8'));
  const latest=Math.max(...snapshot.questions.flatMap((question: {provenance:{retrievedAt:string}[]}) =>
    question.provenance.map(evidence=>Date.parse(evidence.retrievedAt))));
  const bank=chooseBank(snapshot,latest);
  expect(bank.source).toBe('wiki');
  const unique=new Set<string>();
  let state=2317;
  const random=(maximum:number)=>{
    state=(Math.imul(state,1664525)+1013904223)>>>0;
    return Math.floor(state/2**32*maximum);
  };
  for(let i=0;i<200;i++){
    const questions=sampleQuestions(bank.questions,7,{},random);
    expect(new Set(questions.map(q=>q.category)).size).toBe(7);
    expect(new Set(questions.map(q=>q.difficulty)).size).toBeGreaterThanOrEqual(4);
    unique.add(questions.map(q=>q.id).sort().join(','));
    for(const round of privateDeck(questions)) {
      expect(round.prompt).not.toHaveProperty('answers');
      expect(round.prompt).not.toHaveProperty('lookup');
    }
  }
  expect(unique.size).toBe(200);
});
