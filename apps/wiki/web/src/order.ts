import { balanceOf, loadPocket, newSecret, PocketTooSmall, secretHex, type Batch, type Pocket } from '@perm/inscribe';
import { pieceCount } from '../../shared/format';
import { MAX_ARTICLES, MAX_PIECES } from '../../shared/pages';
import { networkFee, POSTAGE } from '../../shared/price';
import { api, type ApiError } from './api';
import { store } from './dom';
import { batchOf, loadJobs, removeJob, reserve, saveJob, settle, writtenArticles, type Job, type Keep } from './jobs';
import { startPayment } from './payment';
import { pocketNet } from './pocket';

/**
 * An order that is too large for one payment. It is written in rounds: each
 * round is a payment of its own, exactly like a small order, paid from the
 * visitor's pocket when its turn comes. So at any moment only one round's money
 * is on its way, and everything else is in the pocket.
 *
 * What a round did is read from its saved job, never counted on the side. A
 * page that closes at any point therefore goes on without paying twice.
 */

export interface Item {
  page: string;
  title: string;
  size: number;
  /** `taken`: others made it permanent, or kept it reserved. It was not paid. */
  state?: 'written' | 'taken';
  /** Reserved by somebody else: not tried again before this time. */
  later?: number;
  tries?: number;
}

export interface Order {
  v: 1;
  id: string;
  createdAt: string;
  edition: string;
  by: string;
  destination: string;
  keep: Keep;
  /** The fee rate the visitor agreed to. Far above it, the order asks again. */
  feeRate: number;
  items: Item[];
  /** Agreed and paid for from the pocket from then on. */
  started: boolean;
  /** No new round until the visitor goes on. */
  paused: boolean;
  /** Nothing new for good; a round that is paid is still finished. */
  stopped?: boolean;
  /** Rounds written so far, by payment address. */
  rounds: string[];
  /** The first inscription, for the cards at the end. */
  txid?: string;
}

const saved = store<Order | null>('permwiki.order.v1', null);

export function loadOrder(): Order | null {
  const o = saved.get();
  return o && o.v === 1 && typeof o.id === 'string' && Array.isArray(o.items) && Array.isArray(o.rounds) ? o : null;
}
export const saveOrder = (o: Order) => saved.set(o);
export const forgetOrder = () => saved.set(null);

export const newOrder = (from: Pick<Order, 'edition' | 'by' | 'destination' | 'keep' | 'feeRate' | 'items'>): Order => ({
  v: 1,
  // Only tells orders apart. It is no key.
  id: Array.from(crypto.getRandomValues(new Uint32Array(2)), (n) => n.toString(36)).join(''),
  createdAt: new Date().toISOString(),
  ...from,
  started: false,
  paused: false,
  rounds: [],
});

// --- Rounds and what they cost ---------------------------------------------------------------

/** The next articles that fit into one payment, in the order they were chosen. */
export function nextRound(items: Item[]): Item[] {
  const out: Item[] = [];
  let pieces = 0;
  for (const item of items) {
    pieces += pieceCount(item.size);
    if (out.length === MAX_ARTICLES || (out.length && pieces > MAX_PIECES)) break;
    out.push(item);
  }
  return out;
}

export function roundsOf(items: Item[]): Item[][] {
  const out: Item[][] = [];
  for (let rest = items; rest.length; rest = rest.slice(out.at(-1)!.length)) out.push(nextRound(rest));
  return out;
}

export const piecesOf = (items: Item[]) => items.reduce((n, i) => n + pieceCount(i.size), 0);

/** What a round takes out of the pocket, in litoshis, a little above the real amount. The rest stays there. */
function roundCost(items: Item[], feeRate: number): number {
  const pieces = piecesOf(items);
  const files = items.reduce((n, i) => n + networkFee(i.size, pieceCount(i.size), feeRate), 0);
  return Math.ceil(files * 1.01 + pieces * (POSTAGE + 60 * feeRate) + 500 * feeRate);
}
export const costOf = (items: Item[], feeRate: number) => BigInt(roundsOf(items).reduce((n, r) => n + roundCost(r, feeRate), 0));

/** At best, in minutes: a block for every round, and no more than fits into the blocks. */
export function minutesOf(items: Item[]): number {
  const vbytes = (r: Item[]) => r.reduce((n, i) => n + networkFee(i.size, pieceCount(i.size), 1), 0);
  const blocks = roundsOf(items).reduce((n, r) => n + Math.max(1, vbytes(r) / 1_000_000), 1);
  return Math.ceil(blocks * 2.5);
}

// --- Where an order stands ---------------------------------------------------------------------

const jobsOf = (o: Order) => loadJobs().filter((j) => j.order === o.id);

/** Articles that still need a round. */
export function waitingItems(o: Order): Item[] {
  const busy = new Set(jobsOf(o).filter((j) => !j.done).flatMap((j) => j.articles.map((a) => a.page)));
  return o.items.filter((i) => !i.state && !busy.has(i.page));
}

/** Take over what finished rounds wrote. Safe to repeat. Must run before finished jobs are forgotten. */
export function countRounds(o = loadOrder()) {
  if (!o) return;
  let changed = false;
  for (const job of jobsOf(o)) {
    if (!job.done || o.rounds.includes(job.address)) continue;
    const written = new Set(writtenArticles(job).map((a) => a.page));
    for (const item of o.items) if (written.has(item.page)) item.state = 'written';
    o.txid ??= job.sent.find((t) => t !== null) ?? undefined;
    o.rounds.push(job.address);
    changed = true;
  }
  if (changed) saveOrder(o);
}

export type Now =
  /** The articles of the next round are reserved and fetched. */
  | 'preparing'
  /** The round's payment is on its way, or its pieces are written. */
  | 'writing'
  /** The change of the last round has to be in a block first. */
  | 'change'
  /** There is not enough in the pocket. */
  | 'empty'
  /** No pocket in this browser. */
  | 'pocket'
  /** Fees rose far above what was agreed. */
  | 'fee'
  /** Everything left is reserved by somebody else. */
  | 'taken'
  | 'paused'
  | 'done';

/** Fees may move this much before the visitor is asked again. */
const FEE_ROOM = 1.5;
const SETTLE_MS = 30_000;
const LATER_MS = 10 * 60_000;
const MAX_TRIES = 6;

export class NotKept extends Error {
  constructor() {
    super('your browser does not keep this order, so nothing more was paid. free some space or leave private browsing, then try again.');
  }
}

export interface Round {
  job: Job;
  batch: Batch;
  payment: ReturnType<typeof startPayment>;
}

export interface Run {
  now: Now;
  /** The round that is being written. */
  round: Round | null;
  /** What the pocket lacks for all that is left, while it is empty. */
  missing: bigint;
  /** How many articles of the next round are reserved, and of how many. */
  prepared: [number, number] | null;
  /** Do one thing. True once there is nothing left to do; may be called again after any error. */
  step(): Promise<boolean>;
}

/** Carries an order through. `changed` is called whenever there is something new to show. */
export function runOrder(o: Order, changed: () => void = () => {}, getPocket: () => Pocket | null = loadPocket): Run {
  const run: Run = { now: 'preparing', round: null, missing: 0n, prepared: null, step };

  const show = (now: Now) => {
    run.now = now;
    changed();
    return false;
  };

  let settledAt = 0;

  async function step(): Promise<boolean> {
    countRounds(o);
    const job = jobsOf(o).find((j) => !j.done);
    if (job) return write(job);
    run.round = null;
    // Looked after between the rounds. A piece the network lost opens its round again.
    // Not at every step: a large round takes many questions.
    if (Date.now() - settledAt > SETTLE_MS) {
      settledAt = Date.now();
      for (const j of jobsOf(o)) await settle(j).catch(() => false);
    }
    if (jobsOf(o).some((j) => !j.done)) return false;

    const left = waitingItems(o);
    if (o.stopped || !left.length) {
      run.now = 'done';
      return true;
    }
    if (o.paused || !o.started) return show('paused');
    return begin(left);
  }

  /** Go on with a round that has its own payment already. */
  async function write(job: Job): Promise<boolean> {
    if (run.round?.job.address !== job.address) {
      run.prepared = null;
      show('preparing');
      const batch = await batchOf(job);
      run.round = { job, batch, payment: startPayment(job, batch, changed) };
    }
    const { payment } = run.round!;
    const mine = run.round!.job;
    if (await payment.step()) {
      countRounds(o);
      run.round = null;
      changed();
      return false;
    }
    if (payment.progress.missing > 0n && !mine.split) {
      if (!mine.pocketTx && (o.paused || o.stopped) && payment.progress.received === 0n) {
        // Nothing was paid for it yet: put it back.
        removeJob(mine.address);
        void api.release(mine.hold).catch(() => {});
        run.round = null;
        return false;
      }
      const pocket = getPocket();
      if (!pocket?.backedUp) return show('pocket');
      try {
        await payment.fromPocket(pocket);
      } catch (err) {
        if (!(err instanceof PocketTooSmall)) throw err;
        const { arriving } = balanceOf(await pocketNet.payments(pocket.address));
        run.missing = err.missing;
        return show(arriving >= err.missing ? 'change' : 'empty');
      }
    }
    return show('writing');
  }

  async function begin(left: Item[]): Promise<boolean> {
    const pocket = getPocket();
    if (!pocket?.backedUp) return show('pocket');
    const [{ feeRate }, coins] = await Promise.all([api.conditions(), pocketNet.payments(pocket.address)]);
    if (feeRate > o.feeRate * FEE_ROOM) return show('fee');
    const free = left.filter((i) => (i.later ?? 0) <= Date.now());
    if (!free.length) return show('taken');
    const items = nextRound(free);
    const { ready, arriving } = balanceOf(coins);
    const cost = costOf(items, feeRate);
    if (ready < cost) {
      const all = costOf(left, feeRate);
      run.missing = all > ready + arriving ? all - ready - arriving : 0n;
      return show(ready + arriving >= cost ? 'change' : 'empty');
    }
    run.prepared = null;
    show('preparing');
    const hold = await reserve(
      items.map((i) => i.page),
      (n) => {
        run.prepared = [n, items.length];
        changed();
      },
      setAside,
    );
    if (!hold) return false;
    try {
      const draft = {
        edition: o.edition,
        articles: hold.articles.map((a) => ({ page: a.page, title: items.find((i) => i.page === a.page)!.title, pieces: a.pieces })),
        by: o.by,
        destination: o.destination,
        keep: o.keep,
        refund: pocket.address,
        feeRate,
        secret: secretHex({ secret: newSecret() }),
      };
      const batch = await batchOf(draft);
      const count = batch.plans.length;
      const job: Job = {
        v: 1,
        app: 'permwiki',
        ...draft,
        order: o.id,
        address: batch.address,
        amount: batch.amount.toString(),
        hold: hold.token,
        createdAt: new Date().toISOString(),
        sent: Array<null>(count).fill(null),
        recorded: Array<boolean>(count).fill(false),
      };
      // Its key must be kept before any money goes there.
      if (!saveJob(job)) throw new NotKept();
      run.round = { job, batch, payment: startPayment(job, batch, changed) };
    } catch (err) {
      void api.release(hold.token).catch(() => {});
      throw err;
    }
    return write(run.round.job);
  }

  /** Others were faster. What is permanent is left out, what is reserved is tried again later. */
  function setAside({ permanent, held }: ApiError['taken']) {
    for (const item of o.items) {
      if (permanent.includes(item.page)) item.state = 'taken';
      if (!held.includes(item.page)) continue;
      item.tries = (item.tries ?? 0) + 1;
      if (item.tries >= MAX_TRIES) item.state = 'taken';
      else item.later = Date.now() + LATER_MS;
    }
    saveOrder(o);
  }

  return run;
}
