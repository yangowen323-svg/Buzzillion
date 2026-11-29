import { mkdir, readFile, rm, copyFile, writeFile } from 'node:fs/promises';
import { build } from 'esbuild';
import { questionSchema } from '../lib/game/schema';
import { validateRelease } from '../lib/wiki/expansion';

const output = 'dist/standalone';
const read = async (file: string) => JSON.parse(await readFile(file, 'utf8')) as unknown;
const encode = (value: string) => value.replace(/[&<>"']/g, character =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character]!);

async function main() {
  const snapshot = validateRelease(await read('data/wiki/questions.v2.json'), await read('data/wiki/release.v2.json'));
  if (snapshot.questions.length !== 500) throw new Error('Expected the complete 500-question Phase 9 release.');
  const questions = snapshot.questions.map(question => questionSchema.parse(question));
  const references = new Map<string, Set<string>>();
  for (const question of snapshot.questions) {
    for (const source of question.provenance) {
      if (source.reuse !== 'factual-reference' || new URL(source.url).protocol !== 'https:') {
        throw new Error('Review usage rights before exporting ' + source.url);
      }
      const urls = references.get(source.publisher) ?? new Set<string>();
      urls.add(source.url);
      references.set(source.publisher, urls);
    }
  }

  const sources = [...references].sort(([left], [right]) => left.localeCompare(right)).map(([publisher, links]) =>
    '<section><h2>' + encode(publisher) + '</h2><ul>' + [...links].sort().map(link =>
      '<li><a href="' + encode(link) + '">' + encode(link) + '</a></li>').join('') + '</ul></section>').join('\n');
  const attribution = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'self'; img-src 'self'; base-uri 'none'">
<title>Sources and credits · Buzzillion</title><link rel="stylesheet" href="./styles.css"></head>
<body><main class="shell main credits"><p><a href="./">Back to Buzzillion</a></p><h1>Sources and credits</h1>
<p>Buzzillion is an unofficial fan project about <a href="https://www.roblox.com/games/1537690962/Bee-Swarm-Simulator">Bee Swarm Simulator by Onett</a>. It is unaffiliated with Onett, Roblox, and the reference publishers.</p>
<p>Buzzillion uses its own question wording and graphics. The cited pages provide reference facts and names. Look for a question’s primary source on its reveal screen.</p>
<p>Fandom wiki community text generally uses <a href="https://creativecommons.org/licenses/by-sa/3.0/">CC BY-SA 3.0</a> under <a href="https://www.fandom.com/licensing">Fandom’s licensing policy</a>, subject to page-specific terms. Source pages and their histories credit the contributors. See also <a href="./third-party-notices.txt">browser library license notices</a>.</p>
${sources}</main></body></html>`;
  const libraries = ['react', 'react-dom', 'scheduler', 'zod'];
  const notices = await Promise.all(libraries.map(async name =>
    name + '\n\n' + await readFile('node_modules/' + name + '/LICENSE', 'utf8')));

  await rm(output, { force: true, recursive: true });
  await mkdir(output, { recursive: true });
  await Promise.all([
    copyFile('standalone/index.html', output + '/index.html'),
    copyFile('standalone/styles.css', output + '/styles.css'),
    copyFile('public/mark.svg', output + '/mark.svg'),
    writeFile(output + '/questions.json', JSON.stringify(questions) + '\n'),
    writeFile(output + '/attribution.html', attribution),
    writeFile(output + '/third-party-notices.txt', notices.join('\n---\n\n')),
    writeFile(output + '/.nojekyll', ''),
    build({ entryPoints: ['standalone/main.tsx'], outfile: output + '/game.js', bundle: true, format: 'esm',
      jsx: 'automatic', minify: true, legalComments: 'eof', target: 'es2022',
      define: { 'process.env.NODE_ENV': '"production"' } }),
  ]);
  console.log('Built GitHub Pages edition with ' + questions.length + ' questions and ' + references.size + ' credited sources.');
}

main().catch(error => { console.error(error); process.exitCode = 1; });
