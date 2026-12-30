import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  arrivals,
  disconnect,
  forgetAccount,
  historyOf,
  keptAt,
  loadAccount,
  loadPocket,
  lookAtSwaps,
  newPocket,
  otherOwner,
  pastSwaps,
  pocketFile,
  saveAccount,
  savePocket,
  shownAccount,
  topUps,
  walletPocket,
  type ExplorerTx,
  type Swap,
  type SwapNet,
} from '../src/index';

const store = new Map<string, string>();
vi.stubGlobal('localStorage', {
  getItem: (k: string) => store.get(k) ?? null,
  setItem: (k: string, v: string) => void store.set(k, v),
  removeItem: (k: string) => void store.delete(k),
});
beforeEach(() => store.clear());

const SOL = 'EFGVx1sYc1v5sQ7cN2m3b4K5p6r7t8u9w1x2y3z43ABh';
const LTC = 'ltc1phaq3lv9ccguwk4wx4djycwhekyeq7rksstnwcw65c6alh6wd2ywsfx7mtt';
const key = new Uint8Array(32).fill(5);

describe('the connected account', () => {
  it('is remembered, and refuses what is not one', () => {
    expect(shownAccount()).toBeNull();
    saveAccount({ kind: 'solana', name: 'Phantom', address: SOL });
    expect(loadAccount()).toEqual({ kind: 'solana', name: 'Phantom', address: SOL });
    store.set('perm.account.v1', JSON.stringify({ kind: 'solana', name: 'x', address: '<img src=x>' }));
    expect(loadAccount()).toBeNull();
    store.set('perm.account.v1', '{');
    expect(loadAccount()).toBeNull();
  });

  it('falls back to a pocket, once it is backed up', () => {
    savePocket(newPocket(key));
    expect(shownAccount()).toBeNull();
    savePocket(walletPocket(key, 'Phantom', SOL));
    expect(shownAccount()).toMatchObject({ kind: 'pocket', name: 'Phantom' });
  });

  it('knows where the inscriptions are', () => {
    const pocket = walletPocket(key, 'Phantom', SOL);
    saveAccount({ kind: 'solana', name: 'Phantom', address: SOL });
    expect(keptAt()).toEqual([]);
    savePocket(pocket);
    expect(keptAt()).toEqual([pocket.keep]);
    saveAccount({ kind: 'litecoin', name: 'LiteScribe', address: LTC });
    expect(keptAt()).toEqual([LTC, pocket.keep]);
  });

  it('notices a pocket of another solana account', () => {
    savePocket(walletPocket(key, 'Phantom', SOL));
    saveAccount({ kind: 'solana', name: 'Phantom', address: SOL });
    expect(otherOwner()).toBeNull();
    saveAccount({ kind: 'solana', name: 'Phantom', address: SOL.replace('E', 'F') });
    expect(otherOwner()).toBe(SOL);
  });

  it('closes a pocket on disconnect only if a wallet opens it again', () => {
    savePocket(walletPocket(key, 'Phantom', SOL));
    disconnect();
    expect(loadPocket()).toBeNull();
    savePocket({ ...newPocket(key), backedUp: true });
    saveAccount({ kind: 'litecoin', name: 'LiteScribe', address: LTC });
    disconnect();
    expect(loadAccount()).toBeNull();
    expect(loadPocket()).not.toBeNull();
    forgetAccount();
  });

  it('is not written into the backup file', () => {
    expect(pocketFile(walletPocket(key, 'Phantom', SOL))).not.toContain(SOL);
  });
});

const tx = (txid: string, from: string, outs: [string, number][], time?: number): ExplorerTx => ({
  txid,
  vin: [{ txid: '0'.repeat(64), vout: 0, prevout: { scriptpubkey_address: from, value: 1e8 } }],
  vout: outs.map(([scriptpubkey_address, value]) => ({ scriptpubkey_address, value })),
  status: { confirmed: !!time, ...(time ? { block_time: time } : {}) },
});

describe('what was put into a pocket', () => {
  it('leaves out its own change', () => {
    const got = arrivals([tx('a', 'other', [['me', 500], ['x', 9], ['me', 20]], 100), tx('b', 'me', [['x', 5], ['me', 7]], 200), tx('c', 'other', [['x', 5]], 300), tx('d', 'other', [['me', 3]])], 'me');
    expect(got).toEqual([{ txid: 'a', value: 520n, confirmed: true, at: 100_000 }, { txid: 'd', value: 3n, confirmed: false }]);
  });

  it('reads older pages until there are none', async () => {
    const page = (from: number, n: number) => Array.from({ length: n }, (_, i) => tx(`t${from + i}`, 'other', [['me', 1]], 1));
    const get = vi.fn(async (path: string) => (path.endsWith('/txs') ? page(0, 25) : path.endsWith('/t24') ? page(25, 4) : []));
    expect(await historyOf(get, 'me')).toHaveLength(29);
    expect(get).toHaveBeenCalledTimes(2);
  });

  const swap = (id: string, state: Swap['state'], startedAt: string, to = 'me'): Swap => ({ v: 1, id, to, lamports: '39100000', service: 'SideShift', page: `https://x/${id}`, startedAt, signature: 's', state });

  it('takes over the last swap of before, and only shows those of this pocket', () => {
    store.set('perm.swap.v1', JSON.stringify(swap('old', 'done', '2026-12-30T10:00:00Z')));
    store.set('perm.swaps.v1', JSON.stringify([swap('new', 'done', '2026-12-30T12:00:00Z'), swap('else', 'done', '2026-12-30T11:00:00Z', 'you'), null, { v: 1 }]));
    expect(pastSwaps('me').map((s) => s.id)).toEqual(['new', 'old']);
  });

  it('asks only about swaps that have not ended, and keeps the answer', async () => {
    store.set('perm.swaps.v1', JSON.stringify([swap('a', 'working', '2026-12-30T12:00:00Z'), { ...swap('b', 'done', '2026-12-30T11:00:00Z'), payout: 'cd' }]));
    const status = vi.fn(async () => ({ state: 'done' as const, payout: 'ab', received: '6200000' }));
    const net = { status } as unknown as SwapNet;
    expect((await lookAtSwaps(net, 'me')).map((s) => s.state)).toEqual(['done', 'done']);
    expect(status).toHaveBeenCalledTimes(1);
    await lookAtSwaps(net, 'me');
    expect(status).toHaveBeenCalledTimes(1);
  });

  it('is one list, newest first, with what is still arriving on top', () => {
    const list = topUps([swap('a', 'done', '2026-12-30T12:00:00Z')], [{ txid: 'f', value: 6_200_000n, confirmed: true, at: Date.parse('2026-12-30T12:20:00Z') }, { txid: 'g', value: 1n, confirmed: false }]);
    expect(list.map((t) => t.amount)).toEqual(['0.00000001 LTC', '0.06200000 LTC', '0.0391 SOL']);
    // One entry, once the service names the transaction that the chain shows.
    const one = topUps([{ ...swap('a', 'done', '2026-12-30T12:00:00Z'), payout: 'f' }], [{ txid: 'f', value: 6_200_000n, confirmed: true, at: 1 }]);
    expect(one).toMatchObject([{ amount: '0.0391 SOL', says: 'became 0.06200000 LTC, arrived in your pocket' }]);
    expect(topUps([{ ...swap('a', 'done', '2026-12-30T12:00:00Z'), page: 'javascript:alert(1)' }], [])[0]!.link).toBeNull();
  });
});
