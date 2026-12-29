import { hex } from '@scure/base';
import { Transaction } from '@scure/btc-signer';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  balanceOf,
  buildBatchRefund,
  buildReveal,
  buildSplit,
  CHAINS,
  emptyPocket,
  isTaproot,
  loadPocket,
  moveKept,
  NeedsAddress,
  newPocket,
  paidFrom,
  parsePocket,
  payFromPocket,
  payOnce,
  planBatch,
  planInscription,
  pocketFile,
  PocketTooSmall,
  savePocket,
  type PocketNet,
  type Utxo,
} from '../src/index';

const pocket = newPocket(new Uint8Array(32).fill(7));
const other = newPocket(new Uint8Array(32).fill(8));
const coin = (value: bigint, n = 1, confirmed = true): Utxo => ({ txid: String(n).repeat(64), vout: 0, value, confirmed });
const outputs = (txHex: string) => {
  const tx = Transaction.fromRaw(hex.decode(txHex));
  return Array.from({ length: tx.outputsLength }, (_, i) => [tx.getOutputAddress(i, CHAINS.litecoin.network), tx.getOutput(i).amount]);
};

const kept = new Map<string, string>();
vi.stubGlobal('localStorage', {
  getItem: (k: string) => kept.get(k) ?? null,
  setItem: (k: string, v: string) => void kept.set(k, v),
  removeItem: (k: string) => void kept.delete(k),
});
beforeEach(() => kept.clear());

describe('a pocket', () => {
  it('has an address every service can pay, and a separate one for inscriptions', () => {
    expect(pocket.address).toMatch(/^ltc1q/);
    expect(isTaproot('litecoin', pocket.keep)).toBe(true);
    expect(newPocket(new Uint8Array(32).fill(7), new Date(pocket.createdAt))).toEqual(pocket);
  });

  it('pays an exact amount and keeps the rest', () => {
    const tx = payFromPocket(pocket, [coin(5_000_000n)], other.address, 200_000n, 2);
    expect(outputs(tx.hex)).toEqual([
      [other.address, 200_000n],
      [pocket.address, 5_000_000n - 200_000n - tx.fee],
    ]);
    // The size is an upper bound: a signature is a byte or so shorter at times.
    expect(Number(tx.fee)).toBeGreaterThanOrEqual(tx.vsize * 2);
    expect(Number(tx.fee)).toBeLessThanOrEqual((tx.vsize + 2) * 2);
  });

  it('spends only money that is in a block', () => {
    const coins = [coin(50_000n), coin(9_000_000n, 2, false)];
    expect(balanceOf(coins)).toEqual({ ready: 50_000n, arriving: 9_000_000n });
    expect(() => payFromPocket(pocket, coins, other.address, 60_000n, 1)).toThrow(PocketTooSmall);
    expect(outputs(payFromPocket(pocket, coins, other.address, 30_000n, 1).hex)[0]).toEqual([other.address, 30_000n]);
    expect(() => payFromPocket(pocket, [], other.address, 1n, 1)).toThrow(PocketTooSmall);
  });

  it('uses few coins, and gives a tiny rest to the network', () => {
    const coins = [coin(20_000n, 1), coin(100_000n, 2), coin(30_000n, 3)];
    const one = payFromPocket(pocket, coins, other.address, 95_000n, 1);
    expect(Transaction.fromRaw(hex.decode(one.hex)).inputsLength).toBe(1);
    expect(outputs(one.hex)).toHaveLength(1);
    expect(Transaction.fromRaw(hex.decode(payFromPocket(pocket, coins, other.address, 125_000n, 1).hex)).inputsLength).toBe(2);
  });

  it('can be emptied', () => {
    const tx = emptyPocket(pocket, [coin(100_000n, 1), coin(50_000n, 2), coin(70_000n, 3, false)], other.address, 1);
    expect(outputs(tx.hex)).toEqual([[other.address, 150_000n - tx.fee]]);
    expect(() => emptyPocket(pocket, [], other.address, 1)).toThrow('no money');
    expect(() => emptyPocket(pocket, [coin(100_000n)], 'bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4', 1)).toThrow('not a litecoin address');
  });

  it('moves each inscription into an output of its own', () => {
    const inscriptions = [coin(10_000n, 1), coin(12_345n, 2), coin(10_000n, 3, false)];
    const tx = moveKept(pocket, inscriptions, [coin(80_000n, 4)], other.keep, 1);
    const read = Transaction.fromRaw(hex.decode(tx.hex));
    expect([0, 1].map((i) => hex.encode(read.getInput(i).txid!))).toEqual(['1'.repeat(64), '2'.repeat(64)]);
    expect(outputs(tx.hex)).toEqual([
      [other.keep, 10_000n],
      [other.keep, 12_345n],
      [pocket.address, 80_000n - tx.fee],
    ]);
    expect(() => moveKept(pocket, inscriptions, [coin(80_000n, 4)], other.address, 1)).toThrow('taproot');
    // The inscriptions themselves never pay the fee.
    expect(() => moveKept(pocket, inscriptions, [], other.keep, 1)).toThrow(PocketTooSmall);
  });

  it('comes back from its backup file, and refuses a damaged one', () => {
    expect(parsePocket(pocketFile(pocket))).toEqual({ ...pocket, backedUp: true });
    expect(() => parsePocket(pocketFile({ ...pocket, address: other.address }))).toThrow('damaged');
    for (const bad of ['', '{}', 'null', '[]']) expect(() => parsePocket(bad), bad).toThrow('not a backup');
  });

  it('is never written over by another one', () => {
    expect(savePocket(pocket)).toBe(true);
    expect(savePocket({ ...pocket, backedUp: true })).toBe(true);
    expect(() => savePocket(other)).toThrow('another');
    expect(loadPocket()).toEqual({ ...pocket, backedUp: true });
  });
});

describe('paying a job from the pocket', () => {
  const network = () => {
    const known = new Set<string>();
    const sent: string[] = [];
    let answer: string | null = null;
    const net: PocketNet = {
      payments: async () => [coin(5_000_000n)],
      feeRate: async () => 1,
      known: async (txid) => known.has(txid),
      async broadcast(txHex) {
        sent.push(txHex);
        if (answer) throw new Error(answer);
        known.add(Transaction.fromRaw(hex.decode(txHex)).id);
      },
    };
    return { net, sent, known, say: (text: string | null) => (answer = text) };
  };
  const job = (): { address: string; pocketTx?: { txid: string; hex: string } } => ({ address: other.address });

  it('never pays twice', async () => {
    const { net, sent } = network();
    const j = job();
    const save = vi.fn();
    await payOnce(net, pocket, j, 100_000n, save);
    await payOnce(net, pocket, j, 100_000n, save);
    expect(sent).toHaveLength(1);
    expect(save).toHaveBeenCalledTimes(1);
  });

  it('sends the same transaction again after a failure', async () => {
    const { net, sent, say } = network();
    const j = job();
    say('no connection');
    await expect(payOnce(net, pocket, j, 100_000n, () => {})).rejects.toThrow('no connection');
    expect(j.pocketTx).toBeDefined();
    say(null);
    await payOnce(net, pocket, j, 100_000n, () => {});
    expect(sent).toHaveLength(2);
    expect(sent[1]).toBe(sent[0]);
  });

  it('makes a new one only when the old one can never happen', async () => {
    const { net, say } = network();
    const j = job();
    say('bad-txns-inputs-missingorspent');
    await expect(payOnce(net, pocket, j, 100_000n, () => {})).rejects.toThrow('missingorspent');
    const first = j.pocketTx!.txid;
    say(null);
    net.payments = async () => [coin(4_000_000n, 2)];
    net.broadcast = vi.fn(async (txHex: string) => {
      if (txHex.includes('1'.repeat(64))) throw new Error('bad-txns-inputs-missingorspent');
    });
    await payOnce(net, pocket, j, 100_000n, () => {});
    expect(j.pocketTx!.txid).not.toBe(first);
  });

  it('does not guess when the network does not answer', async () => {
    const { net, sent } = network();
    const j = job();
    await payOnce(net, pocket, j, 100_000n, () => {});
    net.known = async () => {
      throw new Error('no answer');
    };
    await expect(payOnce(net, pocket, j, 100_000n, () => {})).rejects.toThrow('no answer');
    expect(sent).toHaveLength(1);
  });
});

describe('money that is not needed', () => {
  const item = { contentType: 'text/plain', body: new Uint8Array(100) };
  const input = { destination: other.keep, feeRate: 1, secret: new Uint8Array(32).fill(3) };

  it('goes to its own address, never to somebody who only receives the inscription', () => {
    const batch = planBatch('litecoin', { ...input, items: [item], refund: pocket.address });
    const paid = [coin(batch.amount + 500_000n)];
    expect(outputs(buildSplit(batch, paid).hex)[1]![0]).toBe(pocket.address);
    expect(outputs(buildBatchRefund(batch, paid, 1).hex)[0]![0]).toBe(pocket.address);
    const plan = planInscription('litecoin', { ...input, ...item, refund: pocket.address });
    const out = outputs(buildReveal(plan, [coin(plan.amount + 500_000n)]).hex);
    expect(out.map(([to]) => to)).toEqual([other.keep, pocket.address]);
  });

  it('waits for an address when there is none', () => {
    const batch = planBatch('litecoin', { ...input, items: [item], refund: '' });
    expect(() => buildSplit(batch, [coin(batch.amount + 500_000n)])).toThrow(NeedsAddress);
    expect(() => buildBatchRefund(batch, [coin(batch.amount)], 1)).toThrow(NeedsAddress);
    expect(outputs(buildSplit(batch, [coin(batch.amount)]).hex)).toHaveLength(1);
    const plan = planInscription('litecoin', { ...input, ...item, refund: '' });
    expect(() => buildReveal(plan, [coin(plan.amount + 500_000n)])).toThrow(NeedsAddress);
    expect(outputs(buildReveal(plan, [coin(plan.amount)]).hex)).toHaveLength(1);
  });

  it('knows which inscriptions one payment made', () => {
    const batch = planBatch('litecoin', { ...input, items: [item, { ...item, body: new Uint8Array(200) }] });
    const split = buildSplit(batch, [coin(batch.amount)]);
    const from = batch.plans.map((p, i) => paidFrom(buildReveal(p, [{ txid: split.txid, vout: i, value: p.amount }]).hex));
    expect(from).toEqual([split.txid, split.txid]);
  });
});
