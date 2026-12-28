/**
 * Looks up the articles in edition/topics.txt and writes edition/topics.json:
 * the opening words, picture and size of each, so browsing is instant.
 *
 *   npx tsx scripts/topics.ts [package file or url]
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { buildPage, storedFile } from '../server/article';
import { localFiles } from '../server/local-files';
import { openSource } from '../server/source';
import { openZim } from '../server/zim';
import { pieceCount } from '../shared/format';

const dir = new URL('../edition/', import.meta.url);
const edition = JSON.parse(readFileSync(new URL('edition.json', dir), 'utf8')) as { url: string; edition: string };
const zim = await openZim(
  await openSource(process.argv[2] ?? edition.url),
  gunzipSync(readFileSync(new URL('guide.gz', dir))).toString('utf8').split('\n'),
);
const isLocal = localFiles(gunzipSync(readFileSync(new URL('local-files.gz', dir))));

const short = (s: string) => (s.length < 200 ? s : `${s.slice(0, s.lastIndexOf(' ', 200)).replace(/[,;:]$/, '')}…`);

async function look(title: string) {
  const found = await zim.find(title.replaceAll(' ', '_'));
  const entry = found && (await zim.resolve(found));
  if (!entry) return console.warn('not found:', title);
  const page = await buildPage(zim, entry.path, entry.title, (await zim.read(entry)).toString('utf8'), edition.edition, isLocal);
  if (entry.path !== title.replaceAll(' ', '_')) console.warn(title, 'is now', entry.path);
  const size = (await storedFile(zim, page)).length;
  return {
    page: entry.path,
    title: page.text.title,
    lead: short(page.text.lead),
    image: page.thumb === null ? null : page.imagePaths[page.thumb]!,
    size,
    pieces: pieceCount(size),
  };
}

const lines = readFileSync(new URL('topics.txt', dir), 'utf8').split('\n').filter((l) => l && !l.startsWith('#'));
const topics = lines.map((line) => {
  const at = line.indexOf(':');
  return { name: line.slice(0, at), titles: line.slice(at + 1).split('|').map((t) => t.trim()) };
});
const jobs = topics.flatMap((t) => t.titles);
const results = new Map<string, Awaited<ReturnType<typeof look>>>();
await Promise.all(
  Array.from({ length: 5 }, async () => {
    for (let title = jobs.shift(); title; title = jobs.shift()) results.set(title, await look(title));
  }),
);
const out = topics.map((t) => ({ name: t.name, articles: t.titles.flatMap((x) => results.get(x) ?? []) }));
writeFileSync(new URL('topics.json', dir), `${JSON.stringify(out, null, 1)}\n`);
console.log(results.size, 'articles');
process.exit(0);
