import { Transaction } from '@scure/btc-signer';
import { hex } from '@scure/base';
import { describe, expect, it } from 'vitest';
import {
  buildBatchRefund,
  buildBatchReturn,
  buildReveal,
  buildSplit,
  CHAINS,
  decodeMetadata,
  encodeMetadata,
  fitsUnconfirmed,
  missingAmount,
  planBatch,
  readInscription,
  splitOutput,
  type Utxo,
} from '../src/index';

const DESTINATION = 'ltc1qw508d6qejxtdg4y5r3zarvary0c5xw7kgmn4n9';
const input = {
  items: [1, 2, 3].map((n) => ({
    contentType: 'application/octet-stream',
    body: new Uint8Array(n * 1_000).fill(n),
    metadata: encodeMetadata({ piece: n, by: 'ada' }),
  })),
  destination: DESTINATION,
  feeRate: 1,
  secret: new Uint8Array(32).fill(3),
};
const pay = (value: bigint, n = 1): Utxo => ({ txid: String(n).repeat(64), vout: 0, value });
const outputs = (txHex: string) => {
  const tx = Transaction.fromRaw(hex.decode(txHex), { allowUnknownOutputs: true });
  return Array.from({ length: tx.outputsLength }, (_, i) => tx.getOutput(i).amount!);
};

describe('several inscriptions from one payment', () => {
  const batch = planBatch('litecoin', input);

  it('divides the exact amount and pays the fee rate', () => {
    const split = buildSplit(batch, [pay(batch.amount)]);
    expect(outputs(split.hex)).toEqual(batch.plans.map((p) => p.amount));
    expect(Number(split.fee)).toBeGreaterThanOrEqual(split.vsize);
    expect(batch.fees).toBe(batch.amount - 3n * CHAINS.litecoin.postage);
  });

  it('writes every file with its metadata', () => {
    const split = buildSplit(batch, [pay(batch.amount)]);
    batch.plans.forEach((plan, i) => {
      const found = readInscription(buildReveal(plan, [splitOutput(batch, split.txid, i)]).hex)!;
      expect(found.body).toEqual(input.items[i]!.body);
      expect(decodeMetadata(found.metadata!)).toEqual({ piece: i + 1, by: 'ada' });
    });
  });

  it('waits for the rest of an amount that comes in parts', () => {
    const first = pay(batch.amount / 2n);
    const missing = missingAmount(batch, [first]);
    expect(missing).toBeGreaterThan(batch.amount - first.value);
    expect(() => buildSplit(batch, [first])).toThrow('underpaid');
    const both = [first, pay(missing, 2)];
    expect(missingAmount(batch, both)).toBe(0n);
    expect(outputs(buildSplit(batch, both).hex)).toHaveLength(3);
  });

  it('sends back what is too much, or everything', () => {
    const extra = 500_000n;
    const amounts = outputs(buildSplit(batch, [pay(batch.amount + extra)]).hex);
    expect(amounts).toHaveLength(4);
    expect(amounts[3]).toBeGreaterThan(extra - 100n);
    const refund = buildBatchRefund(batch, [pay(batch.amount)], 1);
    expect(outputs(refund.hex)).toEqual([batch.amount - refund.fee]);
    expect(() => buildBatchRefund(batch, [], 1)).toThrow('nothing');
  });

  it('gives the same transactions again from the same key', () => {
    const again = planBatch('litecoin', input);
    expect(again.address).toBe(batch.address);
    expect(again.amount).toBe(batch.amount);
    const [a, b] = [pay(1_000n), pay(batch.amount, 2)];
    expect(buildSplit(again, [a, b]).txid).toBe(buildSplit(batch, [b, a]).txid);
  });

  it('sends back what was not written, and only that', () => {
    const split = buildSplit(batch, [pay(batch.amount)]);
    const back = buildBatchReturn(batch, split.txid, [0, 2], 1);
    const tx = Transaction.fromRaw(hex.decode(back.hex), { allowUnknownOutputs: true });
    expect([tx.getInput(0).index, tx.getInput(1).index, tx.inputsLength]).toEqual([0, 2, 2]);
    expect(outputs(back.hex)).toEqual([batch.plans[0]!.amount + batch.plans[2]!.amount - back.fee]);
    expect(Number(back.fee)).toBeGreaterThanOrEqual(back.vsize);
    expect(() => buildBatchReturn(batch, split.txid, [], 1)).toThrow('already');
  });

  it('knows when the first reveal has to wait for the split', () => {
    // Measured with Litecoin Core 0.21.5: 66 full pieces were relayed at once, 100 were not.
    const reveal = { vsize: 97_736 };
    expect(fitsUnconfirmed({ vsize: 2_906 }, reveal)).toBe(true);
    expect(fitsUnconfirmed({ vsize: 4_368 }, reveal)).toBe(false);
  });

  it('refuses the same file twice, and nothing at all', () => {
    expect(() => planBatch('litecoin', { ...input, items: [input.items[0]!, input.items[0]!] })).toThrow('twice');
    expect(() => planBatch('litecoin', { ...input, items: [] })).toThrow('nothing');
  });
});

describe('metadata', () => {
  it('comes back as it was written', () => {
    const data = { app: 'x', page: 'Schrödinger’s_cat', piece: 24, big: 70_000, bigger: 4_000_000_000, long: 'a'.repeat(300) };
    expect(decodeMetadata(encodeMetadata(data))).toEqual(data);
  });

  it('answers null for anything else', () => {
    for (const bytes of ['', 'ff', 'a1', 'a16161', 'a1616101ff', 'bfff', 'a1616178ff', 'a161611b0000000000000001', '8101']) {
      expect(decodeMetadata(hex.decode(bytes)), bytes).toBeNull();
    }
    expect(() => encodeMetadata({ n: -1 })).toThrow();
  });
});
