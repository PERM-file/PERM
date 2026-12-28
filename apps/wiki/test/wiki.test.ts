import { createHash } from 'node:crypto';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildReveal, buildSplit, encodeMetadata, planBatch, splitOutput } from '@perm/inscribe';
import { beforeEach, describe, expect, it } from 'vitest';
import { createApp, type Options } from '../server/app';
import { pieces, readText, sha256 } from '../server/article';
import { Ledger } from '../server/ledger';
import { NetworkError, type Litecoin } from '../server/litecoin';
import { localFiles } from '../server/local-files';
import { Wiki } from '../server/wiki';
import { GUIDE_STEP, openZim } from '../server/zim';
import { PIECE_BYTES, PIECE_TYPE, splitFile, wikiPath } from '../shared/format';
import { nameProblem, shownName } from '../shared/names';
import { PACKAGE, sourceOf } from './package';

const hash = (name: string) => createHash('sha1').update(name).digest().subarray(0, 4);
const isLocal = localFiles(Buffer.concat([hash('Logo.png'), hash('Other.jpg')].sort(Buffer.compare)));

const plain = await openZim(sourceOf(PACKAGE));
const every = await plain.range(0, plain.count);
const guide = every.filter((e) => e.rank % GUIDE_STEP === 0).map((e) => e.namespace + e.path);
const zim = await openZim(sourceOf(PACKAGE), guide);

const DESTINATION = planBatch('litecoin', {
  items: [{ contentType: 'text/plain', body: new Uint8Array(1) }],
  destination: 'ltc1qw508d6qejxtdg4y5r3zarvary0c5xw7kgmn4n9',
  feeRate: 1,
  secret: new Uint8Array(32).fill(9),
}).address;

function network() {
  const txs = new Map<string, string>();
  const confirmed = new Set<string>();
  const net: Litecoin = {
    conditions: async () => ({ feeRate: 1, usd: 40 }),
    payments: async () => [],
    async txHex(txid) {
      const tx = txs.get(txid);
      if (!tx) throw new NetworkError('Transaction not found', 404);
      return tx;
    },
    confirmed: async (txid) => (confirmed.has(txid) ? true : txs.has(txid) ? false : null),
    broadcast: async () => 'x',
  };
  return { net, txs, confirmed };
}

const newFolder = () => mkdtempSync(join(tmpdir(), 'wiki-'));
let folder: string;
let chain: ReturnType<typeof network>;
let ledger: Ledger;
let wiki: Wiki;

beforeEach(() => {
  folder = newFolder();
  chain = network();
  ledger = new Ledger(folder, chain.net, [], ['rude']);
  wiki = new Wiki(zim, ledger, '2026-12', isLocal, new Set(['Red_fox']));
});

/** What the browser sends for the pieces of an article. */
async function inscribe(page: string, by: string, change: (body: Uint8Array) => Uint8Array = (b) => b) {
  const all = pieces((await wiki.file(page))!);
  const items = all.map((body, i) => ({
    contentType: PIECE_TYPE,
    body: change(new Uint8Array(body)),
    metadata: encodeMetadata({ app: 'permwiki', edition: '2026-12', page, piece: i + 1, of: all.length, by }),
  }));
  const batch = planBatch('litecoin', { items, destination: DESTINATION, feeRate: 1, secret: new Uint8Array(32).fill(5) });
  const split = buildSplit(batch, [{ txid: 'ab'.repeat(32), vout: 0, value: batch.amount }]);
  return items.map((_, i) => {
    const tx = buildReveal(batch.plans[i]!, [splitOutput(batch, split.txid, i)]);
    chain.txs.set(tx.txid, tx.hex);
    return tx.txid;
  });
}

describe('the package', () => {
  it('finds entries with and without the guide', async () => {
    for (const z of [plain, zim]) {
      expect((await z.find('Red_fox'))?.path).toBe('Red_fox');
      expect((await z.find('Number_1999'))?.path).toBe('Number_1999');
      expect((await z.find('_assets_/ab/Fox.png'))?.mime).toBe('image/png');
      expect(await z.find('Red_fo')).toBeNull();
      expect(await z.find('zzz')).toBeNull();
    }
    for (const path of guide) expect((await zim.find(path.slice(1)))?.path).toBe(path.slice(1));
  });

  it('refuses a guide of another package', async () => {
    await expect(openZim(sourceOf(PACKAGE), ['CA'])).rejects.toThrow('guide');
  });
});

describe('articles', () => {
  it('keeps the text and drops everything that could run or track', async () => {
    const page = (await wiki.read('Red fox'))!;
    const { html } = page.text;
    expect(html).not.toMatch(/script|onclick|javascript|position|<style|hidden|custom-tag|mwAg/);
    expect(html).toContain('kept text');
    expect(html).toContain('text-align:center');
    expect(html).toContain('<a href="/wiki/Gray_wolf#Diet">wolves</a>');
    expect(html).toContain('<a href="/wiki/Dog">dogs</a>');
    expect(html).toContain('href="https://example.org/x"');
    expect(page.text.contents).toEqual([
      [2, 'Diet', 'Diet'],
      [3, 'In winter', 'In_winter'],
    ]);
    expect(page.text.revision).toBe(42);
    expect(page.text.lead).toMatch(/^The red fox is the largest/);
  });

  it('leaves out images that are not on Commons, with their caption', async () => {
    const page = (await wiki.read('Red_fox'))!;
    expect(page.text.images.map((i) => i.name)).toEqual(['Fox.png']);
    expect(page.text.html).not.toContain('film logo');
  });

  it('follows redirects, small first letters and spaces, and hides what is no article', async () => {
    expect((await wiki.read('Vulpes_vulpes'))?.text.page).toBe('Red_fox');
    expect((await wiki.read('red fox'))?.text.page).toBe('Red_fox');
    expect(await wiki.read('Category:Foxes')).toBeNull();
    expect(await wiki.read('_assets_/ab/Fox.png')).toBeNull();
    expect(await wiki.read('Nothing')).toBeNull();
  });

  it('stores an article so that its pieces give it back', async () => {
    const cut = pieces((await wiki.file('Red_fox'))!);
    expect(cut.length).toBe(3);
    expect(cut.every((p) => p.length <= PIECE_BYTES)).toBe(true);
    const again = Buffer.concat(cut);
    const text = readText(again);
    expect(text.title).toBe('Red fox');
    expect(text.images[0]).toMatchObject({ w: 220, h: 150, mime: 'image/png', size: 900_008 });
    expect(splitFile(again).imagesAt + 900_008).toBe(again.length);
    expect(() => splitFile(Buffer.from('something else'))).toThrow();
  });

  it('always stores the same bytes', async () => {
    const other = new Wiki(zim, new Ledger(newFolder(), chain.net), '2026-12', isLocal);
    expect((await other.file('Red_fox'))!.equals((await wiki.file('Red_fox'))!)).toBe(true);
  });

  it('searches by the start of a name, through other names too', async () => {
    expect(await wiki.search('red f')).toEqual([{ page: 'Red_fox', title: 'Red fox' }]);
    expect(await wiki.search('vulpes')).toEqual([{ page: 'Red_fox', title: 'Red fox', via: 'Vulpes vulpes' }]);
    expect(await wiki.search('category')).toEqual([]);
    expect(await wiki.search('  ')).toEqual([]);
    expect((await wiki.search('number')).length).toBe(10);
  });

  it('writes links that lead back to the same article', () => {
    for (const page of ['Red_fox', 'AC/DC', 'What?', '100%', "Schrödinger's_cat", 'C#']) {
      expect(decodeURIComponent(new URL(wikiPath(page), 'http://x').pathname.slice(6))).toBe(page);
    }
  });
});

describe('the map', () => {
  it('leads from areas to single articles', async () => {
    const areas = wiki.map();
    expect(areas.length).toBeGreaterThan(1);
    const all: { page: string }[] = [];
    for (let i = 0; i < areas.length; i++) {
      for (let j = 0; j < wiki.mapArea(i)!.length; j++) all.push(...(await wiki.mapArticles(i, j))!);
    }
    expect(all.some((a) => a.page === 'Number_0700')).toBe(true);
    expect(all.some((a) => a.page.startsWith('Category:') || a.page.startsWith('_'))).toBe(false);
    expect(wiki.mapArea(9_999)).toBeNull();
    expect(await wiki.mapArticles(0, 9_999)).toBeNull();
  });
});

describe('the ledger', () => {
  it('counts an article as permanent once every piece is on chain', async () => {
    ledger.freeze('Red_fox', (await wiki.file('Red_fox'))!);
    const [a, b, c] = await inscribe('Red_fox', 'ada');
    await ledger.claim(a!);
    await ledger.claim(b!);
    expect(ledger.isPermanent('Red_fox')).toBe(false);
    await ledger.claim(c!);
    expect(ledger.permanent()).toMatchObject([{ page: 'Red_fox', by: ['ada'], pieces: 3 }]);
    // The same after a restart.
    const again = new Ledger(folder, chain.net);
    expect(again.isPermanent('Red_fox')).toBe(true);
    expect(again.claimsOf('Red_fox').map((x) => x.piece)).toEqual([1, 2, 3]);
  });

  it('refuses changed bytes, unknown transactions and a second maker', async () => {
    ledger.freeze('Dog', (await wiki.file('Dog'))!);
    const [wrong] = await inscribe('Dog', 'eve', (b) => b.map((x, i) => (i === 40 ? x ^ 1 : x)));
    await expect(ledger.claim(wrong!)).rejects.toThrow('does not match');
    await expect(ledger.claim('00'.repeat(32))).rejects.toThrow('not found');
    const [first] = await inscribe('Dog', 'ada');
    const [second] = await inscribe('Dog', 'bob');
    expect((await ledger.claim(first!)).by).toBe('ada');
    expect((await ledger.claim(first!)).by).toBe('ada');
    await expect(ledger.claim(second!)).rejects.toThrow('permanent already');
  });

  it('shows the name PERM only for the project itself', async () => {
    const file = (await wiki.file('Dog'))!;
    ledger.freeze('Dog', file);
    const [tx] = await inscribe('Dog', 'PERM');
    expect((await ledger.claim(tx!)).by).toBe('anonymous');
    const own = new Ledger(newFolder(), chain.net, [DESTINATION]);
    own.freeze('Dog', file);
    expect((await own.claim(tx!)).by).toBe('PERM');
  });

  it('can hide a name', async () => {
    ledger.freeze('Dog', (await wiki.file('Dog'))!);
    const [tx] = await inscribe('Dog', 'rude');
    await ledger.claim(tx!);
    expect(ledger.permanent()[0]!.by).toEqual(['anonymous']);
  });

  it('follows an inscription into its block', async () => {
    ledger.freeze('Dog', (await wiki.file('Dog'))!);
    const [tx] = await inscribe('Dog', 'ada');
    await ledger.claim(tx!);
    await ledger.refresh();
    expect(ledger.claimsOf('Dog')[0]!.confirmed).toBe(false);
    chain.confirmed.add(tx!);
    await ledger.refresh();
    expect(ledger.claimsOf('Dog')[0]!.confirmed).toBe(true);
  });

  it('holds an article for one person at a time', () => {
    const hold = ledger.hold(['Dog', 'Red_fox'])!;
    expect(ledger.hold(['Dog'])).toBeNull();
    expect(ledger.hold(['Dog'], hold.token)?.token).toBe(hold.token);
    ledger.release(hold.token);
    expect(ledger.hold(['Dog'])).not.toBeNull();
  });

  it('keeps the frozen bytes even if the article would be built differently later', async () => {
    const old = Buffer.from('permwiki1\nold');
    ledger.freeze('Dog', old);
    expect(ledger.freeze('Dog', Buffer.from('new')).equals(old)).toBe(true);
    expect((await wiki.file('Dog'))!.equals(old)).toBe(true);
    expect(ledger.manifest('Dog')!.pieces).toEqual([sha256(old)]);
    ledger.purge();
    expect(ledger.frozen('Dog')).not.toBeNull();
  });
});

describe('names', () => {
  it('reserves PERM and refuses links', () => {
    const bad = ['PERM', 'perm', 'PERM team', 'РЕRМ', 'permWIKI', 'perm-wiki', 'x.com', 'https://a', 'a'.repeat(29)];
    for (const name of bad) expect(nameProblem(name), name).not.toBeNull();
    for (const name of ['', 'ada', 'permafrost', 'Åsa + tom', '山田', 'block 9 club']) expect(nameProblem(name), name).toBeNull();
    expect(shownName('PE\u200bRM')).toBe('anonymous');
    expect(shownName('  ada   l ')).toBe('ada l');
    expect(shownName(7)).toBe('anonymous');
  });
});

describe('the server', () => {
  const app = (more: Partial<Options> = {}) =>
    createApp({
      wiki,
      ledger,
      network: chain.net,
      edition: { edition: '2026-12', articles: 4, bytes: 1 },
      access: { open: true },
      ...more,
    });
  const post = (body: unknown) => ({
    method: 'POST',
    body: JSON.stringify(body),
    headers: { 'Content-Type': 'application/json' },
  });
  const basic = (password: string) => ({
    headers: { Authorization: `Basic ${Buffer.from(`any:${password}`).toString('base64')}` },
  });

  it('stays closed until it is opened or has a password', async () => {
    const closed = app({ access: { open: false } });
    expect((await closed.request('/api/state')).status).toBe(503);
    expect((await closed.request('/api/health')).status).toBe(200);
    const locked = app({ access: { open: false, password: 'fox:1' } });
    const asked = await locked.request('/api/state');
    expect(asked.status).toBe(401);
    expect(`${asked.headers.get('www-authenticate')}${await asked.text()}`).not.toMatch(/perm|wiki/i);
    expect((await locked.request('/api/state', basic('fox'))).status).toBe(401);
    const allowed = await locked.request('/api/state', basic('fox:1'));
    expect(allowed.status).toBe(200);
    expect(allowed.headers.get('x-robots-tag')).toContain('noindex');
    for (let i = 0; i < 19; i++) await locked.request('/api/state', basic(`guess${i}`));
    expect((await locked.request('/api/state', basic('one more'))).status).toBe(429);
    expect((await locked.request('/api/state', basic('fox:1'))).status).toBe(200);
  });

  it('serves articles, images and results', async () => {
    const a = app();
    const page = await a.request('/api/page/Vulpes_vulpes');
    expect(await page.json()).toMatchObject({ page: 'Red_fox', permanent: false, paths: ['_assets_/ab/Fox.png'] });
    expect(page.headers.get('content-security-policy')).toContain("default-src 'none'");
    const image = await a.request('/image/_assets_/ab/Fox.png');
    expect(image.headers.get('content-type')).toBe('image/png');
    expect(image.headers.get('content-security-policy')).toContain('sandbox');
    expect((await a.request('/image/Red_fox')).status).toBe(404);
    expect((await a.request('/api/page/Nope')).status).toBe(404);
    expect((await a.request('/api/page/%E0%A4%A')).status).toBe(400);
  });

  it('takes no payments while they are off', async () => {
    const a = app();
    expect((await a.request('/api/hold', post({ pages: ['Dog'] }))).status).toBe(403);
    expect((await a.request('/api/claims', post({ txid: '00'.repeat(32) }))).status).toBe(403);
    expect((await a.request('/api/ltc/tx', { method: 'POST', body: '00' })).status).toBe(403);
    expect((await a.request('/api/quote', post({ pages: ['Dog'] }))).status).toBe(200);
  });

  it('goes from hold to permanent', async () => {
    const a = app({ payments: true });
    expect((await a.request('/api/hold', post({ pages: ['Dog'] }))).status).toBe(200);
    expect((await a.request('/api/hold', post({ pages: ['Dog'] }))).status).toBe(409);
    expect((await a.request('/api/hold', post({ pages: ['Nope'] }))).status).toBe(400);
    expect((await a.request('/api/hold', post({ pages: 'Dog' }))).status).toBe(400);
    const [tx] = await inscribe('Dog', 'ada');
    expect((await a.request('/api/claims', post({ txid: tx }))).status).toBe(200);
    expect((await a.request('/api/claims', post({ txid: '00'.repeat(32) }))).status).toBe(404);
    const page = await a.request('/api/page/Dog');
    expect(await page.json()).toMatchObject({ permanent: true, title: 'Dog', claims: [{ by: 'ada' }] });
    const file = Buffer.from(await (await a.request('/api/file/Dog')).arrayBuffer());
    expect([sha256(file)]).toEqual(ledger.manifest('Dog')!.pieces);
  });
});
