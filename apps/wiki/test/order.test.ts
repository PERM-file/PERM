import { planBatch, type Pocket } from '@perm/inscribe';
import { beforeEach, expect, it, vi } from 'vitest';

/** A tiny network and server: enough to carry an order through all of its rounds. */
const net = { fee: 1, coins: [] as { txid: string; vout: number; value: number; confirmed: boolean }[], paid: 0, permanent: new Set<string>(), held: new Set<string>(), jobs: 0 };
class ApiError extends Error {
  constructor(message: string, readonly status: number, readonly taken = { permanent: [] as string[], held: [] as string[] }) {
    super(message);
  }
}
const api = {
  conditions: async () => ({ feeRate: net.fee, usd: 40 }),
  payments: async (a: string) => (a === 'pocket' ? net.coins : []),
  confirmed: async () => false,
  release: async () => {},
  hold: async (pages: string[]) => {
    const permanent = pages.filter((p) => net.permanent.has(p));
    const held = pages.filter((p) => net.held.has(p));
    if (permanent.length + held.length) throw new ApiError('taken', 409, { permanent, held });
    return { token: 't', until: 0, articles: pages.map((page) => ({ page, size: 1000, pieces: [page] })) };
  },
};
vi.mock('../web/src/api', () => ({ api, ApiError }));
vi.mock('../web/src/pocket', () => ({ pocketNet: { payments: async (a: string) => (await api.payments(a)).map((u) => ({ ...u, value: BigInt(u.value) })) } }));
vi.mock('../web/src/payment', () => ({
  startPayment: (job: { pocketTx?: unknown; address: string; sent: (string | null)[]; recorded: boolean[]; done?: boolean }) => {
    const progress = { stage: 'waiting', received: 0n, missing: 1n, written: 0, waitingForBlock: false, rest: 0n };
    return {
      progress,
      step: async () => {
        if (!job.pocketTx) return false;
        progress.missing = 0n;
        job.sent = job.sent.map((_, i) => `${job.address}-${i}`);
        job.recorded = job.recorded.map(() => true);
        job.done = true;
        saveJob(job as never);
        return true;
      },
      fromPocket: async () => {
        if (job.pocketTx) return;
        net.paid++;
        job.pocketTx = { txid: 'p', hex: '' };
        saveJob(job as never);
      },
    };
  },
}));
vi.mock('../web/src/jobs', async (original) => ({
  ...(await original<object>()),
  batchOf: async (job: { articles: { pieces: string[] }[] }) => ({ address: `job${++net.jobs}`, amount: 5n, plans: job.articles.flatMap((a) => a.pieces) }),
}));
const kept = new Map<string, string>();
let full = false;
vi.stubGlobal('document', { querySelector: () => null });
vi.stubGlobal('matchMedia', () => ({ matches: true }));
vi.stubGlobal('localStorage', {
  getItem: (k: string) => kept.get(k) ?? null,
  setItem: (k: string, v: string) => {
    if (full) throw new Error('quota');
    kept.set(k, v);
  },
});
const { saveJob, loadJobs } = await import('../web/src/jobs');
const { costOf, countRounds, loadOrder, newOrder, nextRound, roundsOf, runOrder, saveOrder, waitingItems } = await import('../web/src/order');

const pocket = { address: 'pocket', backedUp: true } as Pocket;
const items = (n: number, size = 1_000) => Array.from({ length: n }, (_, i) => ({ page: `P${i}`, title: `P${i}`, size }));
function start(n = 250) {
  const o = newOrder({ edition: '2026-12', by: 'ada', destination: 'x', keep: 'own', feeRate: 1, items: items(n) });
  o.started = true;
  saveOrder(o);
  return o;
}
/** Steps until it ends or says that it waits. */
async function steps(o: ReturnType<typeof start>, most = 40) {
  const run = runOrder(o, undefined, () => pocket);
  for (let i = 0; i < most; i++) if (await run.step()) break;
  return run;
}

beforeEach(() => {
  kept.clear();
  full = false;
  Object.assign(net, { fee: 1, coins: [{ txid: 'c', vout: 0, value: 1e9, confirmed: true }], paid: 0, permanent: new Set(), held: new Set(), jobs: 0 });
});

it('divides an order into payments of at most 100 articles and 100 pieces', () => {
  expect(roundsOf(items(250)).map((r) => r.length)).toEqual([100, 100, 50]);
  expect(roundsOf(items(120, 700_000)).map((r) => r.length)).toEqual([50, 50, 20]);
  expect(nextRound([])).toEqual([]);
});

it('names a price that is enough, and at most 5% above the real one', () => {
  for (const [n, size, feeRate] of [[100, 3_000, 1], [100, 18_000, 3], [20, 388_000, 1]] as const) {
    const { amount } = planBatch('litecoin', {
      items: Array.from({ length: n }, (_, i) => ({ contentType: 'application/x-permwiki', body: new Uint8Array(size).fill(i), metadata: new Uint8Array(150) })),
      destination: 'ltc1pw53jtgez0wf69n06fchp0ctk48620zdscnrj8heh86wykp9mv20q8elgat',
      feeRate,
      secret: new Uint8Array(32).fill(7),
    });
    const cost = Number(costOf(items(n, size), feeRate));
    // The pocket's own transaction, with a few coins in it, comes on top.
    expect(cost).toBeGreaterThan(Number(amount) + 250 * feeRate);
    expect(cost).toBeLessThan(Number(amount) * 1.05);
  }
});

it('writes every article once and pays every round once', async () => {
  const o = start();
  expect((await steps(o)).now).toBe('done');
  expect(net.paid).toBe(3);
  expect(o.items.every((i) => i.state === 'written')).toBe(true);
});

it('goes on after the page was closed at any step, without paying twice', async () => {
  start();
  for (let i = 0; i < 40; i++) {
    const o = loadOrder()!;
    countRounds();
    if (await runOrder(o, undefined, () => pocket).step()) break;
  }
  expect(net.paid).toBe(3);
  expect(loadOrder()!.items.every((i) => i.state === 'written')).toBe(true);
});

it('leaves out what others made permanent, and comes back to what they reserved', async () => {
  net.permanent.add('P1');
  net.held.add('P2');
  const o = start(150);
  expect((await steps(o)).now).toBe('taken');
  expect(o.items.filter((i) => !i.state).map((i) => i.page)).toEqual(['P2']);
  expect(o.items[1]!.state).toBe('taken');
  net.held.clear();
  o.items[2]!.later = 0;
  expect((await steps(o)).now).toBe('done');
  expect(o.items[2]!.state).toBe('written');
});

it('waits for the change, and asks for more when the pocket is empty', async () => {
  const o = start();
  net.coins = [{ txid: 'c', vout: 0, value: 1e9, confirmed: false }];
  expect((await steps(o, 3)).now).toBe('change');
  net.coins = [];
  const run = await steps(o, 3);
  expect(run.now).toBe('empty');
  expect(run.missing).toBe(costOf(o.items, 1));
  expect(net.paid).toBe(0);
});

it('asks again when fees rose far, and starts nothing while paused', async () => {
  const o = start();
  net.fee = 2;
  expect((await steps(o, 3)).now).toBe('fee');
  o.feeRate = 2;
  o.paused = true;
  expect((await steps(o, 3)).now).toBe('paused');
  o.paused = false;
  o.stopped = true;
  expect((await steps(o, 3)).now).toBe('done');
  expect(net.paid).toBe(0);
});

it('pays nothing when the browser does not keep the round', async () => {
  const o = start();
  full = true;
  await expect(steps(o)).rejects.toThrow('does not keep');
  expect(net.paid).toBe(0);
});

it('writes articles again whose money came back', async () => {
  const o = start(3);
  saveJob({
    v: 1, app: 'permwiki', edition: '', by: '', destination: '', address: 'old', hold: '', createdAt: '', feeRate: 1, secret: '01'.repeat(32), amount: '1', order: o.id,
    articles: o.items.map((i) => ({ page: i.page, title: i.title, pieces: ['x'] })),
    sent: ['a', null, null], recorded: [true, false, false], returned: [1, 2], done: true,
  });
  countRounds(o);
  expect(waitingItems(o).map((i) => i.page)).toEqual(['P1', 'P2']);
  expect(loadJobs()).toHaveLength(1);
  expect((await steps(o)).now).toBe('done');
  expect(net.paid).toBe(1);
});
