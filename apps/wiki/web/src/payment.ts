import {
  buildBatchRefund,
  buildReveal,
  buildSplit,
  CHAINS,
  missingAmount,
  splitOutput,
  type Batch,
  type Utxo,
} from '@perm/inscribe';
import { api, ApiError } from './api';
import { removeJob, saveJob, type Job } from './jobs';

/**
 * Carries a payment through: wait for it, divide it, write each piece into the
 * chain, and have the site record it. Every step can be repeated, so it can be
 * stopped at any point and go on later from the saved job.
 */

export interface Progress {
  stage: 'waiting' | 'writing' | 'done';
  received: bigint;
  missing: bigint;
  /** Pieces written so far. */
  written: number;
  /** The first piece is out; the others wait for the next block. */
  waitingForBlock: boolean;
}

const known = (err: unknown) => /already in block ?chain|already-in-mempool|already-known|already in utxo set/i.test((err as Error).message);

async function send(txHex: string) {
  await api.broadcast(txHex).catch((err: unknown) => {
    // Sent before, from here or another tab: the same payment always gives the same transaction.
    if (!known(err)) throw err;
  });
}

const paymentsTo = async (address: string): Promise<Utxo[]> =>
  (await api.payments(address)).map((u) => ({ ...u, value: BigInt(u.value) }));

/** Wallets refuse to send tiny amounts, so a small remainder is rounded up to one they accept. */
export const sendable = (missing: bigint, received: bigint) =>
  received > 0n && missing > 0n && missing < CHAINS.litecoin.dust ? CHAINS.litecoin.dust : missing;

const HOLD_EVERY_MS = 5 * 60_000;

export function startPayment(job: Job, batch: Batch) {
  const count = batch.plans.length;
  const progress: Progress = { stage: 'waiting', received: 0n, missing: BigInt(job.amount), written: 0, waitingForBlock: false };
  let heldAt = 0;
  let utxos: Utxo[] = [];

  /** One round. Returns true once everything is done. */
  async function step(): Promise<boolean> {
    if (!job.split) {
      utxos = await paymentsTo(job.address);
      progress.received = utxos.reduce((n, u) => n + u.value, 0n);
      progress.missing = sendable(missingAmount(batch, utxos), progress.received);
      if (Date.now() - heldAt > HOLD_EVERY_MS) {
        const hold = await api.hold(job.articles.map((a) => a.page), job.hold);
        job.hold = hold.token;
        heldAt = Date.now();
      }
      if (progress.missing > 0n) return false;
      const split = buildSplit(batch, utxos);
      // Saved before it is sent: from here on the money is in the split's outputs.
      job.split = { txid: split.txid, hex: split.hex };
      saveJob(job);
    }
    progress.stage = 'writing';
    progress.missing = 0n;
    const { split } = job;
    const splitState = await api.confirmed(split.txid);
    if (splitState === null) await send(split.hex);

    for (let i = 0; i < count; i++) {
      // The network takes one large transaction on top of an unconfirmed one.
      if (i > 0 && splitState !== true) break;
      if (!job.sent[i]) {
        const reveal = buildReveal(batch.plans[i]!, [splitOutput(batch, split.txid, i)]);
        await send(reveal.hex);
        job.sent[i] = reveal.txid;
        saveJob(job);
        progress.written = job.sent.filter(Boolean).length;
      }
    }
    progress.written = job.sent.filter(Boolean).length;
    progress.waitingForBlock = progress.written < count;

    for (let i = 0; i < count; i++) {
      const txid = job.sent[i];
      if (!txid || job.recorded[i]) continue;
      try {
        await api.claim(txid);
      } catch (err) {
        const status = err instanceof ApiError ? err.status : 0;
        // Not on the network (yet): send it once more in the next round.
        if (status === 404) job.sent[i] = null;
        // 422: somebody else was first. The inscription stays on chain either way.
        if (status !== 422) throw err;
      }
      job.recorded[i] = true;
      saveJob(job);
    }
    if (progress.written < count || !job.recorded.every(Boolean)) return false;
    await returnExtra();
    job.done = true;
    saveJob(job);
    progress.stage = 'done';
    return true;
  }

  /** Somebody paid twice: send it back. */
  async function returnExtra() {
    const extra = (await paymentsTo(job.address)).filter((u) => !job.split!.hex.includes(reversed(u.txid)));
    if (extra.reduce((n, u) => n + u.value, 0n) < CHAINS.litecoin.dust * 4n) return;
    await send(buildBatchRefund(batch, extra, job.feeRate).hex);
  }

  /** Before anything is written: everything back to the visitor's own address. */
  async function refund(): Promise<string> {
    if (job.split) throw new Error('the first piece is being written already');
    const { feeRate } = await api.conditions();
    const tx = buildBatchRefund(batch, await paymentsTo(job.address), feeRate);
    await send(tx.hex);
    await api.release(job.hold).catch(() => {});
    removeJob(job.address);
    return tx.txid;
  }

  return { progress, step, refund };
}

/** Transactions name the ones they spend with the bytes in reverse. */
const reversed = (txid: string) => txid.match(/../g)!.reverse().join('');
