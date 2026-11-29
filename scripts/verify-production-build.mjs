import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import { gzipSync } from 'node:zlib';

const snapshotNames = (await readdir('data/wiki')).filter(name => /^questions\.v\d+\.json$/.test(name)).sort();
assert.ok(snapshotNames.includes('questions.v1.json'));
const snapshots = await Promise.all(snapshotNames.map(async name =>
  JSON.parse(await readFile('data/wiki/' + name, 'utf8'))));
const prompts = [...new Set(snapshots.flatMap(bank => bank.questions.map(question => question.prompt)))];
const serverSecrets = ['SUPABASE_SERVICE_ROLE_KEY','DAILY_CHALLENGE_SEED']
  .map(name => process.env[name]).filter(value => value && value.length >= 20);
let size = 0;
const chunks = (await readdir('.next/static', { recursive: true })).filter(path => path.endsWith('.js'));
assert.ok(chunks.length, 'Run a production build before verification.');
for (const path of chunks) {
  const bytes = await readFile('.next/static/' + path);
  const body = bytes.toString();
  size += gzipSync(bytes).length;
  assert.ok(!/SUPABASE_SERVICE_ROLE_KEY|DAILY_CHALLENGE_SEED|sb_secret_[A-Za-z0-9_-]{20,}|fixture-only-service-role/.test(body),
    `Server credential marker in ${path}`);
  assert.ok(!serverSecrets.some(secret => body.includes(secret)), `Server secret in ${path}`);
  assert.ok(!prompts.some(prompt => body.includes(prompt)), `Question bank prompt in ${path}`);
}
const bankRoutes = ['classic', 'multiplayer', 'matchmaking', 'daily', 'admin/season', 'admin/questions'];
for (const route of bankRoutes) {
  const trace = JSON.parse(await readFile(`.next/server/app/api/${route}/route.js.nft.json`, 'utf8'));
  for (const name of [...snapshotNames, 'release.v2.json']) {
    assert.ok(trace.files.some(path => path.endsWith('/data/wiki/' + name)), `Missing ${name} in ${route} deployment trace`);
  }
}
console.log(`Verified ${chunks.length} JavaScript chunks (${size} gzip bytes), ${prompts.length} private prompts, and ${bankRoutes.length} server bank traces.`);
