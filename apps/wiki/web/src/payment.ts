import {
  buildBatchRefund,
  buildBatchReturn,
  buildReveal,
  buildSplit,
  fitsUnconfirmed,
  CHAINS,
  checkAddress,
  missingAmount,
  NeedsAddress,
  payOnce,
  splitOutput,
  type Batch,
  type Pocket,
  type Utxo,
} from '@perm/inscribe';
import { api, ApiError } from './api';
import { removeJob, saveJob, type Job } from './jobs';
import { pocketNet } from './pocket';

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
  /** Pieces are left that have to wait for the next block. */
  waitingForBlock: boolean;
  /** Money that is not needed, while nobody has said where it should go. */
  rest: bigint;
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

/** `changed` is called after each piece, as a large order takes a while in one round. */
export function startPayment(job: Job, batch: Batch, changed: () => void = () => {}) {
  const count = batch.plans.length;
  const progress: Progress = { stage: 'waiting', received: 0n, missing: BigInt(job.amount), written: 0, waitingForBlock: false, rest: 0n };
  let heldAt = 0;
  let utxos: Utxo[] = [];

  /** One round. Returns true once everything is done. */
  async function step(): Promise<boolean> {
    progress.rest = 0n;
    try {
      return await round();
    } catch (err) {
      if (!(err instanceof NeedsAddress)) throw err;
      progress.rest = err.amount;
      return false;
    }
  }

  async function round(): Promise<boolean> {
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
      job.split = { txid: split.txid, hex: split.hex, vsize: split.vsize };
      saveJob(job);
    }
    progress.stage = 'writing';
    progress.missing = 0n;
    const { split } = job;
    const splitState = await api.confirmed(split.txid);
    if (splitState === null) await send(split.hex);
    if (job.back && (await api.confirmed(job.back.txid)) === null) await send(job.back.hex);
    const returned = new Set(job.returned);
    const all = count - returned.size;

    for (let i = 0; i < count; i++) {
      // The network takes one large transaction on top of an unconfirmed one.
      if (i > 0 && splitState !== true) break;
      if (!job.sent[i] && !returned.has(i)) {
        const reveal = buildReveal(batch.plans[i]!, [splitOutput(batch, split.txid, i)]);
        if (splitState !== true && !fitsUnconfirmed({ vsize: split.vsize ?? split.hex.length / 2 }, reveal)) break;
        await send(reveal.hex);
        job.sent[i] = reveal.txid;
        saveJob(job);
        progress.written = job.sent.filter(Boolean).length;
        changed();
      }
    }
    progress.written = job.sent.filter(Boolean).length;
    progress.waitingForBlock = progress.written < all;

    let lost = false;
    for (let i = 0; i < count; i++) {
      const txid = job.sent[i];
      if (!txid || job.recorded[i]) continue;
      try {
        await api.claim(txid);
      } catch (err) {
        const status = err instanceof ApiError ? err.status : 0;
        // Not on the network (yet): send it once more in the next round.
        if (status === 404) {
          job.sent[i] = null;
          lost = true;
          saveJob(job);
          continue;
        }
        // 422: somebody else was first. The inscription stays on chain either way.
        if (status !== 422) throw err;
      }
      job.recorded[i] = true;
      saveJob(job);
    }
    if (lost) progress.written = job.sent.filter(Boolean).length;
    if (progress.written < all || !job.recorded.every((done, i) => done || returned.has(i))) return false;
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

  /** Where money goes back to, now and for the rest of this job. */
  function sendBackTo(address: string) {
    checkAddress('litecoin', address);
    job.refund = batch.refund = address.trim();
    saveJob(job);
  }

  /** Pay what is missing from the pocket. What is not needed returns there too. */
  async function fromPocket(pocket: Pocket) {
    if (job.split || progress.missing === 0n) return;
    sendBackTo(pocket.address);
    await payOnce(pocketNet, pocket, job, progress.missing, () => saveJob(job));
  }

  /** Before anything is written: everything back to the visitor. */
  async function refund(): Promise<string> {
    if (job.split) throw new Error('the first piece is being written already');
    const { feeRate } = await api.conditions();
    const tx = buildBatchRefund(batch, await paymentsTo(job.address), feeRate);
    await send(tx.hex);
    await api.release(job.hold).catch(() => {});
    removeJob(job.address);
    return tx.txid;
  }

  /**
   * While pieces are being written: stop, and send back the money for those
   * that are not on the network. Returns how many that were.
   */
  async function giveUp(): Promise<{ txid: string; pieces: number }> {
    const { split } = job;
    if (!split) return { txid: await refund(), pieces: count };
    if (job.back) return { txid: job.back.txid, pieces: job.returned!.length };
    const { feeRate } = await api.conditions();
    if ((await api.confirmed(split.txid)) === null) {
      // The network never took the split, so everything is still at the payment address.
      const tx = buildBatchRefund(batch, await paymentsTo(job.address), feeRate);
      await send(tx.hex);
      await api.release(job.hold).catch(() => {});
      removeJob(job.address);
      return { txid: tx.txid, pieces: count };
    }
    const open: number[] = [];
    for (let i = 0; i < count; i++) {
      if (job.sent[i]) continue;
      // Its answer may have been lost on the way: then it is written.
      const reveal = buildReveal(batch.plans[i]!, [splitOutput(batch, split.txid, i)]);
      if ((await api.confirmed(reveal.txid)) === null) open.push(i);
      else job.sent[i] = reveal.txid;
    }
    saveJob(job);
    if (!open.length) throw new Error('every piece is written already. nothing is left to send back.');
    const tx = buildBatchReturn(batch, split.txid, open, feeRate);
    // Saved before it is sent, so that a lost answer can't lead to a second try with other numbers.
    job.returned = open;
    job.back = { txid: tx.txid, hex: tx.hex };
    saveJob(job);
    try {
      await send(tx.hex);
    } catch (err) {
      const taken = await api.confirmed(tx.txid).catch(() => undefined);
      if (taken === null) {
        delete job.returned;
        delete job.back;
        saveJob(job);
      }
      if (taken === null || taken === undefined) throw err;
    }
    // The articles are free again at once, for others or for a new try.
    await api.release(job.hold).catch(() => {});
    return { txid: tx.txid, pieces: open.length };
  }

  return { progress, step, refund, giveUp, sendBackTo, fromPocket };
}

/** Transactions name the ones they spend with the bytes in reverse. */
const reversed = (txid: string) => txid.match(/../g)!.reverse().join('');
