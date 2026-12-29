import { schnorr } from '@noble/curves/secp256k1.js';
import { hex } from '@scure/base';
import { p2tr, Transaction } from '@scure/btc-signer';
import { CHAINS, checkAddress, commitment, planInscription, restAddress, type Chain, type Plan, type SignedTx, type Utxo } from './ordinals';

/**
 * Several inscriptions from one payment.
 *
 *  1. The visitor pays one one-time address.
 *  2. split: the browser divides that payment over one commit address for
 *     each inscription, and sends anything left over back.
 *  3. Each inscription is then revealed on its own, as with a single one.
 *
 * Networks relay at most about 101,000 vbytes of transactions that build on an
 * unconfirmed one, and one large reveal nearly fills that. So after the first
 * reveal the others have to wait until the split is in a block. The split of a
 * large batch can take so much of that room that the first reveal waits too.
 *
 * One key controls every address involved, so at each step the money can still
 * be sent back with that key alone.
 */

export interface Batch {
  chain: Chain;
  secret: Uint8Array;
  destination: string;
  /** Where money goes that is not needed. Left out: to the destination. Empty: nobody has said yet. */
  refund?: string;
  feeRate: number;
  /** One per inscription, in the order of the split's outputs. */
  plans: Plan[];
  /** The one-time address the visitor pays. */
  address: string;
  /** Exact amount it needs when it arrives in one payment. */
  amount: bigint;
  /** Network fees in that amount. The rest stays with the visitor. */
  fees: bigint;
}

/** What networks relay on top of, and including, an unconfirmed transaction, in vbytes. */
const MAX_UNCONFIRMED_VSIZE = 101_000;

/** Whether a reveal is relayed while the split it spends is not in a block yet. */
export const fitsUnconfirmed = (split: { vsize: number }, reveal: { vsize: number }) =>
  split.vsize + reveal.vsize <= MAX_UNCONFIRMED_VSIZE;

const funding = (chain: Chain, secret: Uint8Array) =>
  p2tr(schnorr.getPublicKey(secret), undefined, CHAINS[chain].network);

export function planBatch(
  chain: Chain,
  input: {
    items: { contentType: string; body: Uint8Array; metadata?: Uint8Array }[];
    destination: string;
    feeRate: number;
    secret: Uint8Array;
    refund?: string;
  },
): Batch {
  if (input.items.length === 0) throw new Error('nothing to inscribe');
  const { destination, secret } = input;
  if (input.refund) checkAddress(chain, input.refund);
  const plans = input.items.map((item) =>
    planInscription(chain, { ...item, destination, feeRate: input.feeRate, secret }),
  );
  if (new Set(plans.map((p) => p.address)).size !== plans.length) throw new Error('the same file is in this batch twice');
  const feeRate = plans[0]!.feeRate;
  const batch: Batch = {
    chain,
    secret,
    destination: plans[0]!.destination,
    refund: input.refund,
    feeRate,
    plans,
    address: funding(chain, secret).address!,
    amount: 0n,
    fees: 0n,
  };
  const needed = plans.reduce((n, p) => n + p.amount, 0n);
  const splitFee = splitTx(batch, [{ txid: '00'.repeat(32), vout: 0, value: needed * 2n }], null, false).vsize;
  batch.amount = needed + feeFor(splitFee, feeRate);
  batch.fees = batch.amount - CHAINS[chain].postage * BigInt(plans.length);
  return batch;
}

const feeFor = (vsize: number, feeRate: number) => BigInt(Math.ceil(vsize * feeRate));
const sum = (utxos: Utxo[]) => utxos.reduce((n, u) => n + u.value, 0n);

/** What is still missing at the payment address. Each extra payment costs a little more to spend. */
export function missingAmount(batch: Batch, utxos: Utxo[]): bigint {
  const needed = batch.plans.reduce((n, p) => n + p.amount, 0n);
  const inputs = utxos.length ? utxos : [{ txid: '00'.repeat(32), vout: 0, value: 0n }];
  const left = needed + feeFor(splitTx(batch, inputs, null, false).vsize, batch.feeRate) - sum(utxos);
  if (left <= 0n) return 0n;
  if (!utxos.length) return left;
  const oneMore = [...utxos, { txid: '00'.repeat(32), vout: 0, value: left }];
  return needed + feeFor(splitTx(batch, oneMore, null, false).vsize, batch.feeRate) - sum(utxos);
}

/** Divide the payment over the commit addresses. The same payments always give the same txid. */
export function buildSplit(batch: Batch, utxos: Utxo[]): SignedTx {
  const missing = missingAmount(batch, utxos);
  if (missing > 0n) throw new Error(`underpaid: ${missing} missing`);
  const needed = batch.plans.reduce((n, p) => n + p.amount, 0n);
  const withChange = splitTx(batch, utxos, 0n, false).vsize;
  const change = sum(utxos) - needed - feeFor(withChange, batch.feeRate);
  return splitTx(batch, utxos, change >= CHAINS[batch.chain].dust ? change : null, true);
}

/** The output of the split that pays for inscription number i. */
export const splitOutput = (batch: Batch, splitTxid: string, i: number): Utxo => ({
  txid: splitTxid,
  vout: i,
  value: batch.plans[i]!.amount,
});

function splitTx(batch: Batch, utxos: Utxo[], change: bigint | null, sign: boolean): SignedTx {
  const outputs = batch.plans.map((p) => ({ address: p.address, value: p.amount }));
  if (change !== null) {
    // A draft is only there to be measured.
    outputs.push({ address: sign ? restAddress(batch, change) : batch.refund || batch.destination, value: change });
  }
  return spend(batch, utxos, outputs, sign);
}

/** Before the split: send everything at the payment address back to the visitor. */
export function buildBatchRefund(batch: Batch, utxos: Utxo[], feeRate: number): SignedTx {
  if (utxos.length === 0) throw new Error('there is nothing at the payment address to send back');
  const rate = Math.max(CHAINS[batch.chain].minFeeRate, feeRate);
  const address = restAddress(batch, sum(utxos));
  const to = (value: bigint, sign: boolean) => spend(batch, utxos, [{ address, value }], sign);
  const amount = sum(utxos) - feeFor(to(0n, false).vsize, rate);
  if (amount < CHAINS[batch.chain].dust) throw new Error('the amount at the payment address is too small to send back');
  return to(amount, true);
}

/**
 * After the split: send the money for inscriptions that were not written back
 * to the visitor, all in one transaction. The others are not touched.
 */
export function buildBatchReturn(batch: Batch, splitTxid: string, pieces: number[], feeRate: number): SignedTx {
  if (!pieces.length) throw new Error('every inscription is written already');
  const { network, minFeeRate, dust } = CHAINS[batch.chain];
  const from = pieces.map((i) => ({ ...splitOutput(batch, splitTxid, i), ...commitment(batch.plans[i]!) }));
  const total = from.reduce((n, u) => n + u.value, 0n);
  const build = (to: string, amount: bigint, sign: boolean) => {
    const tx = new Transaction({ allowUnknownOutputs: true, allowUnknownInputs: true, disableScriptCheck: true });
    for (const { txid, vout, value, pubkey, pay } of from) {
      tx.addInput({
        txid,
        index: vout,
        witnessUtxo: { script: pay.script, amount: value },
        tapInternalKey: pubkey,
        tapMerkleRoot: pay.tapMerkleRoot,
        sequence: 0xfffffffd,
      });
    }
    tx.addOutputAddress(to, amount, network);
    if (sign) {
      tx.sign(batch.secret);
      tx.finalize();
    } else {
      for (let i = 0; i < from.length; i++) tx.updateInput(i, { finalScriptWitness: [new Uint8Array(64)] }, true);
    }
    return tx;
  };
  const fee = feeFor(build(batch.refund || batch.destination, total, false).vsize, Math.max(minFeeRate, feeRate));
  const amount = total - fee;
  if (amount < dust) throw new Error('the amount that is left is too small to send back');
  const tx = build(restAddress(batch, amount), amount, true);
  return { hex: hex.encode(tx.extract()), txid: tx.id, vsize: tx.vsize, fee };
}

/** Spend from the payment address with the one-time key. Unsigned drafts have the size of the real one. */
function spend(batch: Batch, utxos: Utxo[], outputs: { address: string; value: bigint }[], sign: boolean): SignedTx {
  const { network } = CHAINS[batch.chain];
  const pay = funding(batch.chain, batch.secret);
  const tx = new Transaction();
  const needed = outputs.reduce((n, o) => n + o.value, 0n);
  const sorted = [...utxos].sort((a, b) => (a.txid === b.txid ? a.vout - b.vout : a.txid < b.txid ? -1 : 1));
  for (const u of sorted) {
    tx.addInput({
      txid: u.txid,
      index: u.vout,
      // A draft may be short of money: it is only there to be measured.
      witnessUtxo: { script: pay.script, amount: sign ? u.value : u.value + needed },
      tapInternalKey: pay.tapInternalKey,
      sequence: 0xfffffffd,
    });
  }
  for (const o of outputs) tx.addOutputAddress(o.address, o.value, network);
  if (sign) {
    tx.sign(batch.secret);
    tx.finalize();
  } else {
    for (let i = 0; i < sorted.length; i++) tx.updateInput(i, { finalScriptWitness: [new Uint8Array(64)] }, true);
  }
  const fee = sum(sorted) - needed;
  return { hex: hex.encode(tx.extract()), txid: tx.id, vsize: tx.vsize, fee };
}
