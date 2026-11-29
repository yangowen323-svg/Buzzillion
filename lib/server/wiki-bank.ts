import 'server-only';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { validateRelease } from '../wiki/expansion';
import { evidenceMaxAgeMs } from '../wiki/generate';
import { chooseBank, type SelectionBank } from './question-repository';

export type { SelectionQuestion } from './question-repository';

let bank: Promise<SelectionBank> | undefined;

async function readJson(name: string): Promise<unknown> {
  return JSON.parse(await readFile(join(process.cwd(), 'data/wiki', name), 'utf8'));
}

async function readLegacyBank(now: number): Promise<SelectionBank> {
  try {
    return chooseBank(await readJson('questions.v1.json'), now);
  } catch {
    return chooseBank(undefined, now);
  }
}

async function readBank(): Promise<SelectionBank> {
  const now = Date.now();
  try {
    const release = await readJson('release.v2.json');
    const snapshot = validateRelease(await readJson('questions.v2.json'), release);
    const current = snapshot.questions.filter(question => question.provenance.every(source => Date.parse(source.retrievedAt) >= now - evidenceMaxAgeMs));
    if (current.length >= 7) {
      if (current.every(question => question.version === 1)) return { source: 'wiki', questions: current };
      // Keep an older reviewed revision available when its exact published
      // policy still covers the card during a versioned release rollout.
      const versions = new Map(current.map(question => [question.id, question.version]));
      const legacy = await readLegacyBank(now);
      const older = legacy.source === 'wiki'
        ? legacy.questions.filter(question => (versions.get(question.id) ?? 0) > (question.version ?? 1))
        : [];
      return { source: 'wiki', questions: [...current, ...older] };
    }
  } catch {
    // The existing reviewed release remains available if the expansion was never approved or packaged.
  }
  return readLegacyBank(now);
}

export function loadBank() {
  bank ??= readBank();
  return bank;
}
