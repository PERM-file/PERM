import { arrivals, historyOf, type ExplorerTx, type Received } from '@perm/core';
import { schnorr } from '@noble/curves/secp256k1.js';
import { hex } from '@scure/base';
import { Address, NETWORK, OutScript, p2tr, RawTx, TaprootControlBlock, Transaction } from '@scure/btc-signer';

/**
 * Ordinals inscriptions on Bitcoin and Litecoin, built entirely in the browser.
 *
 * Two transactions, the standard commit/reveal pattern:
 *  1. commit: the visitor's own wallet sends the exact amount to a one-time
 *     taproot address. Its script tree holds the file inside an envelope.
 *  2. reveal: the browser spends that output through the script, which puts
 *     the file into the chain, and sends the inscribed sats to the visitor.
 *
 * The one-time key never leaves the device. It is also the taproot internal
 * key, so funds sent to the commit address can always be sent back with a
 * plain key-path spend if the reveal cannot go ahead.
 */

export type Chain = 'bitcoin' | 'litecoin';

export interface Network {
  bech32: string;
  pubKeyHash: number;
  scriptHash: number;
  wif: number;
}

export interface ChainInfo {
  id: Chain;
  name: string;
  symbol: 'btc' | 'ltc';
  /** Name of the smallest unit, as wallets show it. */
  unit: 'sats' | 'litoshis';
  network: Network;
  /** mempool.space-compatible API, for fee rates, payments and broadcast. */
  api: string;
  /** Block explorer for a transaction. */
  txUrl: (txid: string) => string;
  /** Ordinals explorer for an inscription. */
  inscriptionUrl: (id: string) => string;
  /** Value of the inscription output, kept by the visitor. */
  postage: bigint;
  /** Smallest change output worth creating; anything less goes to the fee. */
  dust: bigint;
  /** Lowest fee rate PERM uses, in units per vbyte. */
  minFeeRate: number;
}

export const LITECOIN_NETWORK: Network = { bech32: 'ltc', pubKeyHash: 0x30, scriptHash: 0x32, wif: 0xb0 };

export const CHAINS: Record<Chain, ChainInfo> = {
  bitcoin: {
    id: 'bitcoin',
    name: 'bitcoin',
    symbol: 'btc',
    unit: 'sats',
    network: NETWORK,
    api: 'https://mempool.space',
    txUrl: (txid) => `https://mempool.space/tx/${txid}`,
    inscriptionUrl: (id) => `https://ordinals.com/inscription/${id}`,
    postage: 546n,
    dust: 546n,
    minFeeRate: 1,
  },
  litecoin: {
    id: 'litecoin',
    name: 'litecoin',
    symbol: 'ltc',
    unit: 'litoshis',
    network: LITECOIN_NETWORK,
    api: 'https://litecoinspace.org',
    txUrl: (txid) => `https://litecoinspace.org/tx/${txid}`,
    inscriptionUrl: (id) => `https://ordinalslite.com/inscription/${id}`,
    postage: 10_000n,
    dust: 10_000n,
    minFeeRate: 1,
  },
};

/** Largest file PERM inscribes: keeps the reveal under the 400,000-weight standard limit. */
export const MAX_INSCRIPTION_BYTES = 390_000;

/** Script pushes are capped at 520 bytes, so the body goes in chunks of this size. */
const CHUNK = 520;

const OP_0 = 0x00;
const OP_PUSHDATA1 = 0x4c;
const OP_PUSHDATA2 = 0x4d;
const OP_IF = 0x63;
const OP_ENDIF = 0x68;
const OP_CHECKSIG = 0xac;
const LEAF_VERSION = 0xc0;
/** ord's tag for CBOR metadata. One push here, so at most 520 bytes. */
const TAG_METADATA = 5;

const utf8 = new TextEncoder();

function push(data: Uint8Array): Uint8Array {
  const n = data.length;
  if (n > CHUNK) throw new Error(`push of ${n} bytes exceeds ${CHUNK}`);
  const head = n <= 75 ? [n] : n <= 255 ? [OP_PUSHDATA1, n] : [OP_PUSHDATA2, n & 0xff, n >> 8];
  const out = new Uint8Array(head.length + n);
  out.set(head);
  out.set(data, head.length);
  return out;
}

function concat(parts: (Uint8Array | number[])[]): Uint8Array {
  const arrays = parts.map((p) => (p instanceof Uint8Array ? p : Uint8Array.from(p)));
  const out = new Uint8Array(arrays.reduce((n, a) => n + a.length, 0));
  let at = 0;
  for (const a of arrays) {
    out.set(a, at);
    at += a.length;
  }
  return out;
}

/**
 * The tapscript leaf: `<key> OP_CHECKSIG OP_FALSE OP_IF "ord" 1 <content type>
 * 0 <body…> OP_ENDIF`, exactly the envelope `ord` writes and reads, with CBOR
 * metadata under tag 5 when there is any. The tag
 * pushes sit in a branch that never runs, so they need not be minimal.
 */
export function inscriptionScript(
  xOnlyPubkey: Uint8Array,
  contentType: string,
  body: Uint8Array,
  metadata?: Uint8Array,
): Uint8Array {
  if (xOnlyPubkey.length !== 32) throw new Error('expected a 32-byte x-only key');
  const chunks: Uint8Array[] = [];
  for (let i = 0; i < body.length; i += CHUNK) chunks.push(push(body.subarray(i, i + CHUNK)));
  return concat([
    push(xOnlyPubkey),
    [OP_CHECKSIG, OP_0, OP_IF],
    push(utf8.encode('ord')),
    push(Uint8Array.of(1)),
    push(utf8.encode(contentType)),
    ...(metadata ? [push(Uint8Array.of(TAG_METADATA)), push(metadata)] : []),
    [OP_0],
    ...chunks,
    [OP_ENDIF],
  ]);
}

export interface Plan {
  chain: Chain;
  /** One-time key, 32 bytes. Only for this inscription. */
  secret: Uint8Array;
  contentType: string;
  body: Uint8Array;
  /** CBOR shown next to the inscription, such as who made it. */
  metadata?: Uint8Array;
  /** Where the inscription goes. */
  destination: string;
  /** Where money goes that is not needed. Left out: to the destination. Empty: nobody has said yet. */
  refund?: string;
  /** Fee rate for the reveal, in sats (or litoshis) per vbyte. */
  feeRate: number;
  /** The commit address the visitor pays. */
  address: string;
  /** Exact amount the commit address needs: reveal fee plus postage. */
  amount: bigint;
  /** Reveal fee included in amount. */
  revealFee: bigint;
  revealVsize: number;
}

export interface Utxo {
  txid: string;
  vout: number;
  value: bigint;
  /** In a block. Left out where nobody asked. */
  confirmed?: boolean;
  /** Time of its block, in milliseconds, where the explorer says so. */
  at?: number;
}

/** More arrived than needed, and nobody has said yet where the rest should go. */
export class NeedsAddress extends Error {
  constructor(readonly amount: bigint) {
    super('more arrived than needed. please say where the rest should go.');
  }
}

/** The address for money that is not needed, for a transaction that is about to be signed. */
export function restAddress(p: { destination: string; refund?: string }, amount: bigint): string {
  if (p.refund === '') throw new NeedsAddress(amount);
  return p.refund ?? p.destination;
}

export function newSecret(): Uint8Array {
  return schnorr.utils.randomSecretKey();
}

/** Throws a friendly error unless the address is valid on this chain. */
export function checkAddress(chain: Chain, address: string): void {
  try {
    Address(CHAINS[chain].network).decode(address.trim());
  } catch {
    throw new Error(`this is not a ${CHAINS[chain].name} address. check it and paste it again.`);
  }
}

/** Taproot addresses keep inscriptions apart in ordinals-aware wallets. */
export const isTaproot = (chain: Chain, address: string) =>
  address.trim().toLowerCase().startsWith(`${CHAINS[chain].network.bech32}1p`);

export function commitment({ chain, secret, contentType, body, metadata }: Omit<RevealInput, 'destination' | 'feeRate'>) {
  const pubkey = schnorr.getPublicKey(secret);
  const script = inscriptionScript(pubkey, contentType, body, metadata);
  // The one-time key doubles as the internal key, so a key-path refund is always possible.
  const pay = p2tr(pubkey, { script, leafVersion: LEAF_VERSION }, CHAINS[chain].network, true);
  const leaf = pay.tapLeafScript?.[0];
  if (!leaf) throw new Error('taproot leaf missing');
  const controlBlock = TaprootControlBlock.encode(leaf[0]);
  return { pubkey, script, pay, controlBlock };
}

export function planInscription(
  chain: Chain,
  input: {
    contentType: string;
    body: Uint8Array;
    destination: string;
    feeRate: number;
    secret?: Uint8Array;
    metadata?: Uint8Array;
    refund?: string;
  },
): Plan {
  const info = CHAINS[chain];
  if (input.body.length > MAX_INSCRIPTION_BYTES) {
    throw new Error(`the file is too large to inscribe: the limit is ${MAX_INSCRIPTION_BYTES.toLocaleString('en-US')} bytes.`);
  }
  const destination = input.destination.trim();
  checkAddress(chain, destination);
  if (input.refund) checkAddress(chain, input.refund);
  const feeRate = Math.max(info.minFeeRate, input.feeRate);
  const secret = input.secret ?? newSecret();
  // Size the reveal for one payment and no change: an outpoint's length is fixed.
  const probe = [{ txid: '00'.repeat(32), vout: 0, value: 1n << 40n }];
  const draft = {
    chain,
    secret,
    contentType: input.contentType,
    body: input.body,
    metadata: input.metadata,
    destination,
    feeRate,
  };
  const { pay } = commitment(draft);
  const vsize = revealTx(draft, probe, null, false).vsize;
  const revealFee = feeFor(vsize, feeRate);
  return {
    chain,
    secret,
    contentType: input.contentType,
    body: input.body,
    metadata: input.metadata,
    destination,
    refund: input.refund,
    feeRate,
    address: pay.address!,
    amount: revealFee + info.postage,
    revealFee,
    revealVsize: vsize,
  };
}

const feeFor = (vsize: number, feeRate: number) => BigInt(Math.ceil(vsize * feeRate));

export interface SignedTx {
  hex: string;
  txid: string;
  vsize: number;
  fee: bigint;
}

type RevealInput = Pick<Plan, 'chain' | 'secret' | 'contentType' | 'body' | 'metadata' | 'destination' | 'refund' | 'feeRate'>;

/**
 * Build and sign the reveal. The first input carries the inscription through
 * the script path; any further payments to the same address are swept in with
 * key-path spends. Sats above postage and fee go back to the visitor as change,
 * which throws NeedsAddress while nobody has said where that is.
 */
export function buildReveal(plan: RevealInput, utxos: Utxo[]): SignedTx {
  const info = CHAINS[plan.chain];
  if (utxos.length === 0) throw new Error('nothing has been paid to the inscription address yet');
  const total = utxos.reduce((n, u) => n + u.value, 0n);
  // Add change only when it is worth more than dust; otherwise it goes to the fee.
  const changeFee = feeFor(revealTx(plan, utxos, 0n, false).vsize, plan.feeRate);
  const left = total - info.postage - changeFee;
  const change = left >= info.dust ? left : null;
  const fee = change === null ? feeFor(revealTx(plan, utxos, null, false).vsize, plan.feeRate) : changeFee;
  if (total < info.postage + fee) {
    throw new Error(`underpaid: received ${total}, needs ${info.postage + fee}`);
  }
  return revealTx(plan, utxos, change, true);
}

/** Largest payment first: it carries the inscription, so its first sat is inscribed. */
const byValue = (utxos: Utxo[]) => [...utxos].sort((a, b) => (b.value > a.value ? 1 : b.value < a.value ? -1 : 0));

function revealTx(plan: RevealInput, utxos: Utxo[], change: bigint | null, sign: boolean): SignedTx {
  const info = CHAINS[plan.chain];
  const { pubkey, script, pay, controlBlock } = commitment(plan);
  const sorted = byValue(utxos);
  const tx = new Transaction({ allowUnknownOutputs: true, allowUnknownInputs: true, disableScriptCheck: true });
  for (const u of sorted) {
    tx.addInput({
      txid: u.txid,
      index: u.vout,
      witnessUtxo: { script: pay.script, amount: u.value },
      tapInternalKey: pubkey,
      tapMerkleRoot: pay.tapMerkleRoot,
      sequence: 0xfffffffd,
    });
  }
  tx.addOutputAddress(plan.destination, info.postage, info.network);
  if (change !== null) {
    // A draft is only there to be measured.
    const to = sign ? restAddress(plan, change) : plan.refund || plan.destination;
    tx.addOutputAddress(to, change, info.network);
  }

  const prevScripts = sorted.map(() => pay.script);
  const amounts = sorted.map((u) => u.value);
  const sighash = tx.preimageWitnessV1(0, prevScripts, 0, amounts, undefined, script, LEAF_VERSION);
  // Unsigned drafts carry a 64-byte placeholder: the same size as a real signature.
  const sig = sign ? schnorr.sign(sighash, plan.secret) : new Uint8Array(64);
  tx.updateInput(0, { finalScriptWitness: [sig, script, controlBlock] }, true);
  for (let i = 1; i < sorted.length; i++) {
    if (sign) {
      tx.signIdx(plan.secret, i);
      tx.finalizeIdx(i);
    } else {
      tx.updateInput(i, { finalScriptWitness: [new Uint8Array(64)] }, true);
    }
  }
  const total = sorted.reduce((n, u) => n + u.value, 0n);
  const fee = total - info.postage - (change ?? 0n);
  return { hex: hex.encode(tx.extract()), txid: tx.id, vsize: tx.vsize, fee };
}

/**
 * Send everything at the commit address back to the visitor with key-path
 * spends: the way out when an inscription should not go ahead.
 */
export function buildRefund(plan: RevealInput, utxos: Utxo[], to: string, feeRate: number): SignedTx {
  const info = CHAINS[plan.chain];
  if (utxos.length === 0) throw new Error('there is nothing at the inscription address to send back');
  checkAddress(plan.chain, to);
  const { pubkey, pay } = commitment(plan);
  const total = utxos.reduce((n, u) => n + u.value, 0n);
  const build = (amount: bigint, sign: boolean) => {
    const tx = new Transaction({ allowUnknownOutputs: true, allowUnknownInputs: true, disableScriptCheck: true });
    for (const u of utxos) {
      tx.addInput({
        txid: u.txid,
        index: u.vout,
        witnessUtxo: { script: pay.script, amount: u.value },
        tapInternalKey: pubkey,
        tapMerkleRoot: pay.tapMerkleRoot,
        sequence: 0xfffffffd,
      });
    }
    tx.addOutputAddress(to.trim(), amount, info.network);
    for (let i = 0; i < utxos.length; i++) {
      if (sign) {
        tx.signIdx(plan.secret, i);
        tx.finalizeIdx(i);
      } else {
        tx.updateInput(i, { finalScriptWitness: [new Uint8Array(64)] }, true);
      }
    }
    return tx;
  };
  const fee = feeFor(build(total, false).vsize, Math.max(info.minFeeRate, feeRate));
  const amount = total - fee;
  if (amount < info.dust) throw new Error('the amount at the inscription address is too small to send back');
  const tx = build(amount, true);
  return { hex: hex.encode(tx.extract()), txid: tx.id, vsize: tx.vsize, fee };
}

/**
 * Read the inscription back out of a reveal transaction: the content type
 * and body of the envelope in the first input's tapscript. Null when the
 * transaction carries none. Used to check what the chain actually holds.
 */
export function readInscription(txHex: string): { contentType: string; body: Uint8Array; metadata?: Uint8Array } | null {
  const witness = RawTx.decode(hex.decode(txHex)).witnesses?.[0];
  if (!witness || witness.length < 3) return null;
  const script = witness[witness.length - 2]!;
  const pushes: (Uint8Array | number)[] = [];
  for (let i = 0; i < script.length; ) {
    const op = script[i++]!;
    let n = -1;
    if (op >= 1 && op <= 75) n = op;
    else if (op === OP_PUSHDATA1) n = script[i++]!;
    else if (op === OP_PUSHDATA2) {
      n = script[i]! | (script[i + 1]! << 8);
      i += 2;
    }
    if (n < 0) pushes.push(op);
    else {
      if (i + n > script.length) return null;
      pushes.push(script.subarray(i, i + n));
      i += n;
    }
  }
  const isBytes = (x: unknown, s: string) => x instanceof Uint8Array && new TextDecoder().decode(x) === s;
  const start = pushes.findIndex((x, i) => x === OP_0 && pushes[i + 1] === OP_IF && isBytes(pushes[i + 2], 'ord'));
  if (start < 0) return null;
  let contentType = '';
  const metadata: Uint8Array[] = [];
  const chunks: Uint8Array[] = [];
  let i = start + 3;
  for (; i < pushes.length && pushes[i] !== OP_0; i += 2) {
    const tag = pushes[i];
    const value = pushes[i + 1];
    if (tag instanceof Uint8Array && tag.length === 1 && tag[0] === 1 && value instanceof Uint8Array) {
      contentType = new TextDecoder().decode(value);
    }
    if (tag instanceof Uint8Array && tag.length === 1 && tag[0] === TAG_METADATA && value instanceof Uint8Array) {
      metadata.push(value);
    }
  }
  for (i += 1; i < pushes.length && pushes[i] !== OP_ENDIF; i++) {
    const c = pushes[i];
    if (!(c instanceof Uint8Array)) return null;
    chunks.push(c);
  }
  return { contentType, body: concat(chunks), ...(metadata.length ? { metadata: concat(metadata) } : {}) };
}

/** Whether a transaction's first output, where an inscription lands, pays this address. */
export function landsAt(chain: Chain, txHex: string, address: string): boolean {
  const script = RawTx.decode(hex.decode(txHex)).outputs[0]?.script;
  return !!script && hex.encode(script) === hex.encode(outputScript(chain, address));
}

/** The address a transaction's first output pays, or null for a script without one. */
export function landingAddress(chain: Chain, txHex: string): string | null {
  const script = RawTx.decode(hex.decode(txHex)).outputs[0]?.script;
  try {
    return script ? Address(CHAINS[chain].network).encode(OutScript.decode(script)) : null;
  } catch {
    return null;
  }
}

/** The transaction whose output a transaction spends first: the same for everything one payment was divided into. */
export const paidFrom = (txHex: string): string => hex.encode(RawTx.decode(hex.decode(txHex)).inputs[0]!.txid);

/** The reveal transaction as the network holds it. */
export const fetchTxHex = async (chain: Chain, txid: string): Promise<string> =>
  (await detour(chain)) ? (await fromRelay<{ hex: string }>('/hex', { txid })).hex : apiText(chain, `/tx/${txid}/hex`);

/** The inscription's id, as ordinals explorers show it. */
export const inscriptionId = (revealTxid: string) => `${revealTxid}i0`;

/** Output script for an address, for checking what a wallet reports. */
export const outputScript = (chain: Chain, address: string) =>
  OutScript.encode(Address(CHAINS[chain].network).decode(address.trim()));

// --- Network ------------------------------------------------------------------

async function apiText(chain: Chain, path: string, init?: RequestInit): Promise<string> {
  const res = await fetch(`${CHAINS[chain].api}/api${path}`, { ...init, signal: AbortSignal.timeout(15_000) });
  const text = await res.text();
  if (!res.ok) throw new Error(`${CHAINS[chain].name} network answered ${res.status}: ${text.slice(0, 200)}`);
  return text.trim();
}

/**
 * A site's own server that answers for Litecoin while the explorer above is
 * behind: it would still answer, but with old balances. Not set: the explorer
 * is always asked directly.
 */
let relay: string | null = null;
let asked: { at: number; behind: Promise<boolean> } | null = null;
export function relayLitecoin(base: string | null) {
  relay = base;
  asked = null;
}

async function fromRelay<T>(path: string, body?: unknown): Promise<T> {
  const res = await fetch(relay + path, {
    ...(body === undefined ? {} : { method: 'POST', body: typeof body === 'string' ? body : JSON.stringify(body), headers: { 'Content-Type': typeof body === 'string' ? 'text/plain' : 'application/json' } }),
    signal: AbortSignal.timeout(40_000),
  });
  const json = (await res.json().catch(() => ({}))) as { error?: string };
  if (!res.ok) throw new Error(json.error ?? `litecoin network answered ${res.status}`);
  return json as T;
}

/** Whether to ask the site's server. When it can't tell, the explorer is asked as always. */
async function detour(chain: Chain): Promise<boolean> {
  if (chain !== 'litecoin' || relay === null) return false;
  if (!asked || Date.now() - asked.at > 60_000) {
    const res = fetch(`${relay}/behind`, { signal: AbortSignal.timeout(20_000) });
    asked = {
      at: Date.now(),
      behind: res.then(
        async (r) => {
          const json = (await r.json().catch(() => ({}))) as { behind?: boolean; error?: string };
          // No explorer is up to date: old balances would only mislead, so that is said instead.
          if (r.status === 502 && json.error) throw new Error(json.error);
          return json.behind === true;
        },
        () => false,
      ),
    };
  }
  return asked.behind;
}

const apiJson = async <T>(chain: Chain, path: string): Promise<T> => JSON.parse(await apiText(chain, path)) as T;

/** Fee rate a reveal needs to confirm within about half an hour. */
export async function feeRate(chain: Chain): Promise<number> {
  if (await detour(chain)) return Math.max(CHAINS[chain].minFeeRate, (await fromRelay<{ feeRate: number }>('/fee')).feeRate);
  const f = await apiJson<{ halfHourFee: number }>(chain, '/v1/fees/recommended');
  if (!(f.halfHourFee > 0)) throw new Error('no fee rate available');
  return Math.max(CHAINS[chain].minFeeRate, f.halfHourFee);
}

/** Payments waiting at an address, confirmed or not. */
export async function paymentsTo(chain: Chain, address: string): Promise<Utxo[]> {
  if (await detour(chain)) {
    const list = await fromRelay<{ txid: string; vout: number; value: number; confirmed: boolean }[]>('/payments', { address });
    return list.map((u) => ({ ...u, value: BigInt(u.value) }));
  }
  type Found = { txid: string; vout: number; value: number; status?: { confirmed?: boolean; block_time?: number } };
  const list = await apiJson<Found[]>(chain, `/address/${address}/utxo`);
  return list.map((u) => ({
    txid: u.txid,
    vout: u.vout,
    value: BigInt(u.value),
    confirmed: u.status?.confirmed === true,
    ...(u.status?.block_time ? { at: u.status.block_time * 1000 } : {}),
  }));
}

export { arrivals, historyOf, type ExplorerTx, type Received };

/** Everything that came to an address from outside, newest first. */
export async function receivedBy(chain: Chain, address: string): Promise<Received[]> {
  if (await detour(chain)) {
    const list = await fromRelay<(Omit<Received, 'value'> & { value: number })[]>('/received', { address });
    return list.map((r) => ({ ...r, value: BigInt(r.value) }));
  }
  return arrivals(await historyOf((path) => apiJson<ExplorerTx[]>(chain, path), address), address);
}

export async function broadcast(chain: Chain, txHex: string): Promise<string> {
  if (await detour(chain)) return (await fromRelay<{ txid: string }>('/tx', txHex)).txid;
  return apiText(chain, '/tx', { method: 'POST', body: txHex });
}

/**
 * Whether the network has a transaction. Explorers answer "not confirmed" for
 * the status of one they have never seen, so this asks for the transaction
 * itself. Throws when nobody can be asked: that is not the same as a no.
 */
export async function isKnown(chain: Chain, txid: string): Promise<boolean> {
  if (await detour(chain)) return (await fromRelay<{ known: boolean }>('/known', { txid })).known;
  const url = `${CHAINS[chain].api}/api/tx/${txid}/hex`;
  const res = await fetch(url, { method: 'HEAD', signal: AbortSignal.timeout(15_000) });
  if (res.ok) return true;
  if (res.status === 404) return false;
  throw new Error(`${CHAINS[chain].name} network answered ${res.status}`);
}

// --- Amounts ------------------------------------------------------------------

/** 12345n → "0.00012345". */
export function formatCoins(value: bigint): string {
  const whole = value / 100_000_000n;
  const frac = (value % 100_000_000n).toString().padStart(8, '0');
  return `${whole}.${frac}`;
}

export const secretHex = (p: Pick<Plan, 'secret'>) => hex.encode(p.secret);
export const secretFromHex = (s: string) => hex.decode(s);
