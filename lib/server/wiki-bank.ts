import 'server-only';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { chooseBank, sampleQuestions, type QuestionRepository } from './question-repository';

let bank: Promise<ReturnType<typeof chooseBank>> | undefined;

export function loadBank() {
  bank ??= readFile(join(process.cwd(), 'data/wiki/questions.v1.json'), 'utf8')
    .then(bytes => chooseBank(JSON.parse(bytes)))
    .catch(() => chooseBank(undefined));
  return bank;
}

export const classicQuestionRepository: QuestionRepository = {
  async sample(count, filters) {
    return sampleQuestions((await loadBank()).questions, count, filters);
  },
};
