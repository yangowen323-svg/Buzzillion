import { readFile } from 'node:fs/promises';
import { validateRelease } from '../../lib/wiki/expansion';
import legacy from '../../data/wiki/questions.v1.json';

async function readReleasedQuestions() {
  try {
    const [snapshot, release] = await Promise.all([
      readFile('data/wiki/questions.v2.json', 'utf8'), readFile('data/wiki/release.v2.json', 'utf8'),
    ]);
    return validateRelease(JSON.parse(snapshot), JSON.parse(release)).questions;
  } catch {
    return legacy.questions;
  }
}

export const releasedQuestions = readReleasedQuestions();
