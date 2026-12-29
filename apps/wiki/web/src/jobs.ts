import { hex } from '@scure/base';
import { sha256 } from '@noble/hashes/sha2.js';
import { CHAINS, encodeMetadata, planBatch, secretFromHex, type Batch } from '@perm/inscribe';
import { PIECE_BYTES, PIECE_TYPE } from '../../shared/format';
import { api, ApiError, type Hold } from './api';
import { store } from './dom';

/** Who keeps the inscriptions. */
export type Keep = 'own' | 'other' | 'pocket' | 'perm';
const KEEPS: unknown[] = [undefined, 'own', 'other', 'pocket', 'perm'] satisfies (Keep | undefined)[];

/**
 * A payment in progress. The one-time key in it is the only way to finish or
 * to get the money back, so it is kept in this browser and offered as a backup
 * file. It never leaves the device. The articles themselves are fetched again
 * when needed and checked against the fingerprints kept here.
 */
export interface Job {
  v: 1;
  app: 'permwiki';
  edition: string;
  articles: { page: string; title: string; pieces: string[] }[];
  /** Name under the articles; empty for anonymous. */
  by: string;
  destination: string;
  /** Whose address that is. Left out in jobs from before this could be chosen: the visitor's own. */
  keep?: Keep;
  /** Where money goes back to. Empty until somebody says so; left out in old jobs: to the destination. */
  refund?: string;
  feeRate: number;
  /** One-time key, hex. */
  secret: string;
  /** What the visitor pays, in litoshis, and where. */
  address: string;
  amount: string;
  /** Reserves the articles while they are paid for. */
  hold: string;
  createdAt: string;
  /** The payment out of the visitor's pocket, if that is how it was paid. */
  pocketTx?: { txid: string; hex: string };
  split?: { txid: string; hex: string; vsize?: number };
  /** Txid of each inscription once sent, in order. */
  sent: (string | null)[];
  /** Pieces that were not written: their money went back. */
  returned?: number[];
  /** The transaction that sent it back. */
  back?: { txid: string; hex: string };
  /** How many of them the site has recorded, by position. */
  recorded: boolean[];
  /** Everything is written; kept until every piece is in a block. */
  done?: boolean;
  /** The large order that this payment is one round of. */
  order?: string;
  /** How many inscriptions are known to be in a block, counted from the first. */
  confirmed?: number;
}

const saved = store<Job[]>('permwiki.jobs.v1', []);

export const loadJobs = () => saved.get().filter(isJob);
/** False when the browser would not keep it. */
export const saveJob = (job: Job) => saved.set([...loadJobs().filter((j) => j.address !== job.address), job]);
export const removeJob = (address: string) => saved.set(loadJobs().filter((j) => j.address !== address));

/** The articles of a job that are complete on chain: all of them, unless the order was stopped. */
export function writtenArticles(job: Job) {
  let from = 0;
  return job.articles.filter((a) => {
    const mine = job.sent.slice(from, (from += a.pieces.length));
    return mine.every(Boolean);
  });
}

/** The payment that still needs its owner. */
export const openJob = () => loadJobs().find((j) => !j.done);

/**
 * A transaction can still be lost before it is in a block. So a written job is
 * looked after until then, and opened again if the network forgot a piece.
 * Returns true once the job needs nothing more.
 */
export async function settle(job: Job): Promise<boolean> {
  if (job.back) {
    const state = await api.confirmed(job.back.txid);
    if (state === null) await api.broadcast(job.back.hex);
    if (!state) return false;
  }
  for (let i = job.confirmed ?? 0; i < job.sent.length; i++) {
    if (job.returned?.includes(i)) {
      job.confirmed = i + 1;
      continue;
    }
    const confirmed = await api.confirmed(job.sent[i]!);
    if (confirmed === null) {
      job.done = false;
      // Where one piece was lost, others may be too: look at all of them at once.
      for (let k = i; k < job.sent.length; k++) {
        if (job.returned?.includes(k)) continue;
        if (k > i && (await api.confirmed(job.sent[k]!)) !== null) continue;
        job.sent[k] = null;
        job.recorded[k] = false;
      }
    }
    if (confirmed) job.confirmed = i + 1;
    saveJob(job);
    if (!confirmed) return false;
  }
  removeJob(job.address);
  return true;
}

export async function settleAll() {
  for (const job of loadJobs()) if (job.done) await settle(job);
}

const AT_ONCE = 10;

/**
 * Reserve articles, a few at a time: the server has to put each one together
 * first, and one request for all of them could take longer than a connection
 * lasts. When one is taken, none stays reserved, unless `without` goes on
 * without it. Then there may be none left: null.
 */
export async function reserve(pages: string[], reserved: (n: number) => void, without?: (taken: ApiError['taken']) => void): Promise<Hold | null> {
  let hold = null as Hold | null;
  const part = async (some: string[]): Promise<Hold | null> => {
    if (!some.length) return null;
    try {
      return await api.hold(some, hold?.token);
    } catch (err) {
      if (!without || !(err instanceof ApiError) || err.status !== 409) throw err;
      const gone = new Set([...err.taken.permanent, ...err.taken.held]);
      if (!some.some((page) => gone.has(page))) throw err;
      without(err.taken);
      return part(some.filter((page) => !gone.has(page)));
    }
  };
  try {
    for (let i = 0; i < pages.length; i += AT_ONCE) {
      const next = await part(pages.slice(i, i + AT_ONCE));
      if (next) hold = { ...next, articles: [...(hold?.articles ?? []), ...next.articles] };
      reserved(Math.min(i + AT_ONCE, pages.length));
    }
  } catch (err) {
    if (hold) void api.release(hold.token).catch(() => {});
    throw err;
  }
  return hold;
}

/** Fetch the articles and work out every transaction. Refuses anything that does not match. */
export async function batchOf(
  job: Pick<Job, 'edition' | 'articles' | 'by' | 'destination' | 'refund' | 'feeRate' | 'secret'> & { address?: string; amount?: string },
): Promise<Batch> {
  const files: Uint8Array[] = [];
  for (let i = 0; i < job.articles.length; i += 10) {
    files.push(...(await Promise.all(job.articles.slice(i, i + 10).map((a) => api.file(a.page)))));
  }
  const items = job.articles.flatMap((a, n) =>
    a.pieces.map((want, i) => {
      const body = files[n]!.slice(i * PIECE_BYTES, (i + 1) * PIECE_BYTES);
      if (hex.encode(sha256(body)) !== want) throw new Error(`"${a.title}" does not match its fingerprint. nothing was sent`);
      const metadata = encodeMetadata({
        app: 'permwiki',
        edition: job.edition,
        page: a.page,
        piece: i + 1,
        of: a.pieces.length,
        ...(job.by ? { by: job.by } : {}),
      });
      return { contentType: PIECE_TYPE, body, metadata };
    }),
  );
  const batch = planBatch('litecoin', { items, destination: job.destination, refund: job.refund, feeRate: job.feeRate, secret: secretFromHex(job.secret) });
  if ((job.address && batch.address !== job.address) || (job.amount && batch.amount.toString() !== job.amount)) {
    throw new Error('this backup is damaged: its key does not match its address');
  }
  return batch;
}

export const backupName = (job: Job) => `permwiki-${job.createdAt.slice(0, 10)}-${job.address.slice(-6)}-backup.json`;

export const backupText = (job: Job) =>
  JSON.stringify(
    {
      ...job,
      note: `permWIKI payment backup. Open "PERM an article" on the site and choose "continue with a backup file" to finish or to get your ${CHAINS.litecoin.symbol} back. The key inside can spend what was sent to ${job.address}: keep this file private until everything is done.`,
    },
    null,
    2,
  );

export function parseBackup(text: string): Job {
  try {
    const job: unknown = JSON.parse(text);
    if (isJob(job)) return job;
  } catch {
    // Not JSON at all: same answer.
  }
  throw new Error('this is not a permWIKI backup file.');
}

function isJob(x: unknown): x is Job {
  const j = x as Partial<Job> | null;
  const texts = [j?.edition, j?.by, j?.destination, j?.address, j?.hold, j?.createdAt];
  return (
    !!j &&
    j.v === 1 &&
    j.app === 'permwiki' &&
    texts.every((t) => typeof t === 'string') &&
    KEEPS.includes(j.keep) &&
    (j.refund === undefined || typeof j.refund === 'string') &&
    typeof j.feeRate === 'number' &&
    /^[0-9a-f]{64}$/.test(j.secret ?? '') &&
    /^[0-9]+$/.test(j.amount ?? '') &&
    Array.isArray(j.articles) &&
    j.articles.every((a) => typeof a.page === 'string' && typeof a.title === 'string' && Array.isArray(a.pieces)) &&
    Array.isArray(j.sent) &&
    Array.isArray(j.recorded)
  );
}
