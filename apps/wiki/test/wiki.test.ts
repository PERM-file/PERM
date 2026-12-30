import { createHash } from 'node:crypto';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildReveal, buildSplit, encodeMetadata, planBatch, splitOutput } from '@perm/inscribe';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp, type Options } from '../server/app';
import { pieces, readText, sha256 } from '../server/article';
import { Ledger, NoRoom } from '../server/ledger';
import { latest } from '../server/latest';
import { litecoin, NetworkError, type Litecoin } from '../server/litecoin';
import { localFiles } from '../server/local-files';
import { sponsorAddress } from '../server/sponsor';
import { Busy, Wiki } from '../server/wiki';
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
    behind: async () => false,
    payments: async () => [],
    received: async () => [{ txid: '1'.repeat(64), value: 5_000_000, confirmed: true, at: 1_700_000_000_000 }],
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
async function inscribe(page: string, by: string, change: (body: Uint8Array) => Uint8Array = (b) => b, payment = 'ab') {
  const all = pieces((await wiki.file(page))!);
  const items = all.map((body, i) => ({
    contentType: PIECE_TYPE,
    body: change(new Uint8Array(body)),
    metadata: encodeMetadata({ app: 'permwiki', edition: '2026-12', page, piece: i + 1, of: all.length, by }),
  }));
  const batch = planBatch('litecoin', { items, destination: DESTINATION, feeRate: 1, secret: new Uint8Array(32).fill(5) });
  const split = buildSplit(batch, [{ txid: payment.repeat(32), vout: 0, value: batch.amount }]);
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

  it('knows what each wallet made permanent, and keeps addresses out of articles', async () => {
    ledger.freeze('Dog', (await wiki.file('Dog'))!);
    const dog = await inscribe('Dog', 'ada');
    for (const tx of dog) await ledger.claim(tx);
    const mine = ledger.wallet(DESTINATION);
    expect(mine).toMatchObject({ place: 1, wallets: 1, articles: [{ page: 'Dog', by: ['ada'], pieces: dog.length, txid: dog[0] }] });
    expect(mine.articles[0]!.bytes).toBe(ledger.manifest('Dog')!.size);
    expect(ledger.wallet('ltc1qnobody')).toEqual({ articles: [], place: 0, wallets: 1 });
    expect(JSON.stringify(ledger.claimsOf('Dog'))).not.toContain(DESTINATION);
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

describe('sponsors', () => {
  it('share an address, but stay apart in the news and out of the ranking', async () => {
    const own = new Ledger(newFolder(), chain.net, [], [], undefined, DESTINATION);
    for (const [page, payment] of [['Dog', 'aa'], ['Red_fox', 'bb']] as const) {
      own.freeze(page, (await wiki.file(page))!);
      for (const tx of await inscribe(page, '', undefined, payment)) {
        await own.claim(tx);
        chain.confirmed.add(tx);
      }
    }
    await own.refresh();
    expect(latest(own.settled(), []).filter((n) => n.kind === 'articles')).toHaveLength(2);
    expect(own.wallet('ltc1qnobody').wallets).toBe(0);
    expect(own.wallet(DESTINATION).place).toBe(0);
    expect(JSON.stringify(own.claimsOf('Dog'))).not.toMatch(/"(to|from)"/);
  });

  it('need an address that is not the project\'s own', () => {
    const taproot = 'ltc1p6ldp8takcwj3f4t0g429l2gtd8wr5fkvjgn34kt6f54gz8e8g3yspw7mj2';
    expect(sponsorAddress(undefined, [])).toEqual({});
    expect(sponsorAddress(` ${taproot} `, [])).toEqual({ address: taproot });
    expect(sponsorAddress(taproot, [taproot.toUpperCase()]).problem).toContain('PERM_ADDRESSES');
    expect(sponsorAddress('ltc1qw508d6qejxtdg4y5r3zarvary0c5xw7kgmn4n9', []).problem).toContain('taproot');
    expect(sponsorAddress('hello', []).problem).toContain('not a litecoin address');
  });
});

describe('the explorer', () => {
  it('tells an unknown transaction from one that waits', async () => {
    const answers: Record<string, [number, string]> = {
      '/tx/a/status': [200, '{"confirmed":true}'],
      '/tx/b/status': [200, '{"confirmed":false}'],
      '/tx/b/hex': [200, ''],
      // What litecoinspace.org says about a transaction it has never seen.
      '/tx/c/status': [200, '{"confirmed":false}'],
      '/tx/c/hex': [404, ''],
      '/tx/d/status': [200, '{"confirmed":false}'],
      '/tx/d/hex': [502, ''],
    };
    vi.stubGlobal('fetch', async (url: string) => {
      const [status, body] = answers[url.replace('http://x', '')]!;
      return new Response(body, { status });
    });
    const net = litecoin('http://x');
    expect([await net.confirmed('a'), await net.confirmed('b'), await net.confirmed('c')]).toEqual([true, false, null]);
    await expect(net.confirmed('d')).rejects.toThrow('502');
    vi.unstubAllGlobals();
  });
});

describe('protection against misuse', () => {
  it('makes room for new payments, never at the cost of paid or held articles', () => {
    const small = new Ledger(folder, chain.net, [], [], 1_000);
    const file = Buffer.alloc(400);
    small.freezeAll([{ page: 'A', file }, { page: 'B', file }]);
    small.hold(['B']);
    small.freezeAll([{ page: 'C', file }]);
    expect(small.frozen('A')).toBeNull();
    expect(small.manifest('A')).toBeNull();
    expect(small.frozen('B')).not.toBeNull();
    small.hold(['C']);
    expect(() => small.freezeAll([{ page: 'D', file }])).toThrow(NoRoom);
    expect(small.frozen('D')).toBeNull();
  });

  it('still records a payment whose article had to make room', async () => {
    const [tx] = await inscribe('Dog', 'ada');
    await expect(ledger.claim(tx!)).rejects.toThrow('does not match');
    expect((await ledger.claim(tx!, (page) => wiki.file(page))).by).toBe('ada');
    expect(ledger.isPermanent('Dog')).toBe(true);
  });

  it('refuses to queue without end', async () => {
    const all = await Promise.allSettled(Array.from({ length: 300 }, (_, i) => wiki.file(`Number_${String(i).padStart(4, '0')}`)));
    const busy = all.filter((r) => r.status === 'rejected');
    expect(busy.length).toBe(96);
    expect(busy.every((r) => r.reason instanceof Busy)).toBe(true);
    // Afterwards everything works again.
    expect(await wiki.file('Number_0299')).not.toBeNull();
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
      ...more,
    });
  const post = (body: unknown) => ({
    method: 'POST',
    body: JSON.stringify(body),
    headers: { 'Content-Type': 'application/json' },
  });

  it('stays out of search engines until that is switched on', async () => {
    const quiet = await app().request('/robots.txt');
    expect(await quiet.text()).toMatch(/Disallow: \/\n/);
    expect(quiet.headers.get('x-robots-tag')).toContain('noindex');
    const listed = await app({ indexed: true }).request('/robots.txt');
    expect(await listed.text()).not.toMatch(/Disallow: \/\n/);
    expect(listed.headers.get('x-robots-tag')).toBeNull();
    expect(await (await app().request('/api/state')).json()).toMatchObject({ listed: false });
    expect(await (await app({ indexed: true }).request('/api/state')).json()).toMatchObject({ listed: true });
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

  it('limits how many articles one visitor can reserve, but not renewing', async () => {
    const a = app({ payments: true });
    const pages = (from: number) => Array.from({ length: 50 }, (_, i) => `Number_${String(from + i).padStart(4, '0')}`);
    const first = await a.request('/api/hold', post({ pages: pages(0) }));
    const { token } = (await first.json()) as { token: string };
    for (let i = 1; i < 5; i++) expect((await a.request('/api/hold', post({ pages: pages(i * 50) }))).status).toBe(200);
    const over = await a.request('/api/hold', post({ pages: ['Dog'] }));
    expect(over.status).toBe(429);
    expect(Number(over.headers.get('retry-after'))).toBeGreaterThan(0);
    expect((await a.request('/api/hold', post({ pages: pages(0), token }))).status).toBe(200);
  });

  it('gives a reservation back once its article is permanent, and only once', async () => {
    const a = app({ payments: true });
    const pages = (from: number, n: number) => Array.from({ length: n }, (_, i) => `Number_${String(from + i).padStart(4, '0')}`);
    expect((await a.request('/api/hold', post({ pages: ['Dog', ...pages(0, 49)] }))).status).toBe(200);
    for (let i = 1; i < 5; i++) expect((await a.request('/api/hold', post({ pages: pages(i * 50, 50) }))).status).toBe(200);
    const [txid] = await inscribe('Dog', 'ada');
    // Sent several times at once, and once more later.
    const sent = await Promise.all([1, 2, 3].map(() => a.request('/api/claims', post({ txid }))));
    expect(sent.map((r) => r.status)).toEqual([200, 200, 200]);
    expect((await a.request('/api/claims', post({ txid }))).status).toBe(200);
    expect((await a.request('/api/hold', post({ pages: ['Number_0600'] }))).status).toBe(200);
    expect((await a.request('/api/hold', post({ pages: ['Number_0601'] }))).status).toBe(429);
  });

  it('names the articles that are taken', async () => {
    const a = app({ payments: true });
    const [txid] = await inscribe('Dog', 'ada');
    await a.request('/api/claims', post({ txid }));
    await a.request('/api/hold', post({ pages: ['Red_fox'] }));
    const res = await a.request('/api/hold', post({ pages: ['Dog', 'Red_fox', 'Number_0001'] }));
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ permanent: ['Dog'], held: ['Red_fox'] });
  });

  it('logs why an order can not go on, without the address', async () => {
    const lines: string[] = [];
    const warn = vi.spyOn(console, 'warn').mockImplementation((line: string) => void lines.push(line));
    chain.net.payments = async () => {
      throw new NetworkError('gateway timeout', 504);
    };
    const a = app({ payments: true });
    expect(await (await a.request(`/api/ltc/received/${DESTINATION}`)).json()).toMatchObject([{ value: 5_000_000, confirmed: true }]);
    expect((await a.request('/api/ltc/received/no')).status).toBe(400);
    for (let i = 0; i < 3; i++) expect((await a.request(`/api/ltc/payments/${DESTINATION}`)).status).toBe(502);
    warn.mockRestore();
    expect(lines.map((l) => JSON.parse(l))).toEqual([{ trouble: 'EXPLORER', step: 'api/ltc/payments', answer: 'gateway timeout' }]);
  });

  it('accepts only its own kind of reservation token', async () => {
    const a = app({ payments: true });
    const res = await a.request('/api/hold', post({ pages: ['Dog'], token: 'x'.repeat(5_000) }));
    expect(((await res.json()) as { token: string }).token).toMatch(/^[0-9a-f]{32}$/);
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
