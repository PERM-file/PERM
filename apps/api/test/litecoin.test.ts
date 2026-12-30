import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../src/app.js';
import { litecoin, litecoinFromSettings } from '../src/litecoin.js';

const NOW = Math.floor(Date.now() / 1000);
const ID = 'ab'.repeat(32);
const ADDRESS = 'ltc1qwzpyg3zwx4euly5qavcu757qju427m0e9g8ukh';

/** Newest first: money on its way, a payment of the address itself with its change, and money in a block. */
const HISTORY = [
  { txid: '3'.repeat(64), vin: [{ txid: ID, vout: 0, prevout: { scriptpubkey_address: 'other', value: 900 } }], vout: [{ scriptpubkey_address: ADDRESS, value: 800 }], status: { confirmed: false } },
  { txid: '2'.repeat(64), vin: [{ txid: ID, vout: 0, prevout: { scriptpubkey_address: ADDRESS, value: 900 } }], vout: [{ scriptpubkey_address: ADDRESS, value: 700 }], status: { confirmed: true, block_time: 1_700_000_100 } },
  { txid: '1'.repeat(64), vin: [{ txid: ID, vout: 0, prevout: { scriptpubkey_address: 'other', value: 900 } }], vout: [{ value: 0 }, { scriptpubkey_address: ADDRESS, value: 300 }, { scriptpubkey_address: ADDRESS, value: 200 }], status: { confirmed: true, block_time: 1_700_000_000 } },
];
const ARRIVED = [
  { txid: '3'.repeat(64), value: 800, confirmed: false },
  { txid: '1'.repeat(64), value: 500, confirmed: true, at: 1_700_000_000_000 },
];
const asBlockbook = (t: (typeof HISTORY)[number]) => ({
  txid: t.txid,
  vin: t.vin.map((i) => ({ addresses: [i.prevout.scriptpubkey_address], value: String(i.prevout.value) })),
  vout: t.vout.map((o) => ({ addresses: o.scriptpubkey_address ? [o.scriptpubkey_address] : null, value: String(o.value) })),
  confirmations: t.status.confirmed ? 3 : 0,
  blockTime: t.status.block_time ?? NOW,
});

/** Two explorers, each with its own newest block and its own trouble. */
function explorers(a: { height: number; age?: number; down?: boolean }, b: { height: number; age?: number; down?: boolean }) {
  const asked: string[] = [];
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
    asked.push(url);
    const json = (x: unknown, status = 200) => new Response(JSON.stringify(x), { status });
    if (url.startsWith('http://a')) {
      if (a.down) return json('gateway', 502);
      const path = url.slice(8);
      if (path === '/v1/blocks') return json([{ height: a.height, timestamp: NOW - (a.age ?? 60) }]);
      if (path === '/v1/prices') return json({ USD: 40 });
      if (path === '/v1/fees/recommended') return json({ halfHourFee: 2 });
      if (path.endsWith('/utxo')) return json([{ txid: ID, vout: 1, value: 5, status: { confirmed: true } }]);
      if (path === '/tx') return new Response('from a');
      if (path === `/address/${ADDRESS}/txs`) return json(HISTORY);
      return json('?', 404);
    }
    if (b.down) return json('gateway', 502);
    const path = url.slice(8);
    if (path === '') return json({ blockbook: { bestHeight: b.height, lastBlockTime: new Date((NOW - (b.age ?? 60)) * 1000).toISOString() } });
    if (path === '/estimatefee/3') return json({ result: '0.00001501' });
    if (path === `/utxo/${ADDRESS}`) return json([{ txid: ID, vout: 0, value: '23456789', height: 5, confirmations: 4 }, { txid: ID, vout: 2, value: '7', confirmations: 0 }]);
    if (path === `/address/${ADDRESS}?details=txs&pageSize=200`) return json({ transactions: HISTORY.map(asBlockbook) });
    if (path === `/tx/${ID}`) return json({ txid: ID, hex: 'beef', confirmations: 0 });
    if (path === '/sendtx/') return init!.body === 'bad0' ? json({ error: { message: '-26: min relay fee not met' } }, 400) : json({ result: ID });
    return json({ error: `Transaction '${path}' not found` }, 400);
  });
  return { net: litecoin('http://a', 'http://b'), asked };
}
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('litecoin through two explorers', () => {
  it('uses the first one while it follows the chain', async () => {
    const { net } = explorers({ height: 100 }, { height: 102 });
    expect(await net.behind()).toBe(false);
    expect(await net.payments(ADDRESS)).toEqual([{ txid: ID, vout: 1, value: 5, confirmed: true }]);
    expect(await net.conditions()).toEqual({ feeRate: 2, usd: 40 });
  });

  it('uses the second one when the first still answers, but with an old chain', async () => {
    const { net, asked } = explorers({ height: 100, age: 36_000 }, { height: 300 });
    expect(await net.behind()).toBe(true);
    expect(await net.payments(ADDRESS)).toEqual([
      { txid: ID, vout: 0, value: 23456789, confirmed: true },
      { txid: ID, vout: 2, value: 7, confirmed: false },
    ]);
    expect([await net.confirmed(ID), await net.confirmed('cd'.repeat(32))]).toEqual([false, null]);
    expect(await net.txHex(ID)).toBe('beef');
    expect(await net.broadcast('beef')).toBe(ID);
    await expect(net.broadcast('bad0')).rejects.toThrow(/^-26: min relay fee not met$/);
    expect(await net.conditions()).toEqual({ feeRate: 1.51, usd: 40 });
    // One look at the heights serves all of it.
    expect(asked.filter((u) => u.endsWith('/v1/blocks'))).toHaveLength(1);
  });

  it('lists what arrived the same way from both, without the change of own payments', async () => {
    for (const height of [100, 300]) {
      const { net } = explorers({ height: 100 }, { height });
      expect(await net.behind()).toBe(height === 300);
      expect(await net.received(ADDRESS)).toEqual(ARRIVED);
    }
  });

  it('uses the second one when the first is down', async () => {
    const { net } = explorers({ height: 100, down: true }, { height: 100 });
    expect((await net.payments(ADDRESS))[0]!.value).toBe(23456789);
    expect((await net.conditions()).usd).toBeNull();
  });

  it('says so instead of showing old balances when nobody is up to date', async () => {
    for (const b of [{ height: 300, down: true }, { height: 100, age: 36_000 }]) {
      const { net } = explorers({ height: 100, age: 36_000 }, b);
      await expect(net.payments(ADDRESS)).rejects.toThrow('10 hours behind');
    }
  });

  it('leaves an explorer of your own alone', () => {
    const { asked } = explorers({ height: 1 }, { height: 1 });
    vi.stubGlobal('fetch', async (url: string) => (asked.push(url), Response.json([])));
    return litecoinFromSettings({ LITECOIN_API: 'http://mine' })
      .payments(ADDRESS)
      .then(() => expect(asked.every((u) => u.startsWith('http://mine'))).toBe(true));
  });
});

describe('litecoin for the browser', () => {
  const deps = { conditions: async () => null as never, submit: async () => null as never };
  const post = (app: ReturnType<typeof createApp>, path: string, body: string) => app.request(path, { method: 'POST', body, headers: { 'Content-Type': 'application/json' } });

  it('answers what the pocket needs', async () => {
    const { net } = explorers({ height: 100, age: 36_000 }, { height: 300 });
    const app = createApp(deps, { inscriptions: true, litecoin: net });
    expect(await (await app.request('/api/ltc/behind')).json()).toEqual({ behind: true });
    expect(await (await app.request('/api/ltc/fee')).json()).toEqual({ feeRate: 1.51 });
    expect((await (await post(app, '/api/ltc/payments', JSON.stringify({ address: ADDRESS }))).json())[0].value).toBe(23456789);
    expect(await (await post(app, '/api/ltc/received', JSON.stringify({ address: ADDRESS }))).json()).toEqual(ARRIVED);
    expect(await (await post(app, '/api/ltc/known', JSON.stringify({ txid: ID }))).json()).toEqual({ known: true });
    expect(await (await post(app, '/api/ltc/known', JSON.stringify({ txid: 'cd'.repeat(32) }))).json()).toEqual({ known: false });
    expect(await (await post(app, '/api/ltc/hex', JSON.stringify({ txid: ID }))).json()).toEqual({ hex: 'beef' });
    // A whole inscription fits, anything else stays small.
    expect(await (await post(app, '/api/ltc/tx', 'ab'.repeat(400_000))).json()).toEqual({ txid: ID });
    expect((await post(app, '/api/ltc/tx', 'ab'.repeat(500_000))).status).toBe(413);
    expect((await post(app, '/api/ltc/known', 'ab'.repeat(20_000))).status).toBe(413);
    for (const [path, body] of [['payments', '{"address":"../x"}'], ['received', '{"address":"../x"}'], ['known', '{}'], ['hex', '{"txid":"x"}'], ['tx', 'zz']]) expect((await post(app, `/api/ltc/${path}`, body!)).status).toBe(400);
  });

  it('is only there with inscriptions', async () => {
    const { net } = explorers({ height: 1 }, { height: 1 });
    expect((await createApp(deps, { litecoin: net }).request('/api/ltc/behind')).status).toBe(404);
  });
});
