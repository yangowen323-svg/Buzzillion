import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import { gzipSync } from 'node:zlib';

const bank = JSON.parse(await readFile('data/wiki/questions.v1.json', 'utf8'));
const prompts = bank.questions.map(question => question.prompt);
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
for (const route of ['classic','multiplayer','matchmaking','daily','admin/season']) {
  const trace = JSON.parse(await readFile(`.next/server/app/api/${route}/route.js.nft.json`, 'utf8'));
  assert.ok(trace.files.some(path => path.endsWith('/data/wiki/questions.v1.json')), `Missing bank in ${route} deployment trace`);
}
console.log(`Verified ${chunks.length} JavaScript chunks, ${size} gzip bytes across all routes, and 5 server bank traces.`);
