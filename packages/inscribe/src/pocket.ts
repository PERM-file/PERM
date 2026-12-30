import { schnorr, secp256k1 } from '@noble/curves/secp256k1.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { hex } from '@scure/base';
import { p2tr, p2wpkh, Transaction } from '@scure/btc-signer';
import { announce, POCKET_STORE as KEY } from './account';
import { CHAINS, checkAddress, isTaproot, newSecret, type Received, type SignedTx, type Utxo } from './ordinals';

/**
 * A pocket: a small amount of Litecoin whose key exists only in the visitor's
 * browser. It comes back from their Solana wallet (see solana.ts) or from a
 * backup file. It is filled once, from any wallet,
 * exchange or swap service, and then pays for many inscriptions. Nobody else
 * can spend from it, and nobody can restore it.
 *
 * It has two addresses. Money goes to a plain ltc1q address, which every
 * service can send to. Inscriptions go to a taproot address of their own, so
 * that they are never spent as money.
 */

/** What the interface suggests, in one place. Amounts in US dollars. */
export const POCKET = { name: 'pocket', fill: [3, 5], most: 20 } as const;

export interface Pocket {
  v: 1;
  app: 'perm-pocket';
  /** The key, hex. */
  secret: string;
  /** Where money goes. */
  address: string;
  /** Where inscriptions go. */
  keep: string;
  createdAt: string;
  /** The visitor can get it back: from the backup file, or from the wallet below. Before that, no money may be sent here. */
  backedUp: boolean;
  /** Name of the Solana wallet that opens it again. */
  wallet?: string;
  /** The Solana address that opened it. */
  account?: string;
}

const CHAIN = CHAINS.litecoin;
/** Most inscriptions moved in one transaction. */
export const MAX_MOVED = 50;

const keepKey = (secret: Uint8Array) => {
  const label = new TextEncoder().encode('perm pocket: inscriptions');
  return sha256(new Uint8Array([...label, ...secret]));
};

function keys(secret: Uint8Array) {
  const keep = keepKey(secret);
  return {
    money: { key: secret, pay: p2wpkh(secp256k1.getPublicKey(secret, true), CHAIN.network) },
    keep: { key: keep, pay: p2tr(schnorr.getPublicKey(keep), undefined, CHAIN.network) },
  };
}

/** The pocket that a Solana wallet opens. Its key has been checked: the wallet gives it again. */
export const walletPocket = (key: Uint8Array, wallet: string, account?: string): Pocket => ({ ...newPocket(key), backedUp: true, wallet, ...(account ? { account } : {}) });

export function newPocket(secret = newSecret(), createdAt = new Date()): Pocket {
  const { money, keep } = keys(secret);
  return {
    v: 1,
    app: 'perm-pocket',
    secret: hex.encode(secret),
    address: money.pay.address!,
    keep: keep.pay.address!,
    createdAt: createdAt.toISOString(),
    backedUp: false,
  };
}

// --- Money -------------------------------------------------------------------------

const sum = (utxos: Utxo[]) => utxos.reduce((n, u) => n + u.value, 0n);

/**
 * Only money in a block is spent. A chain of unconfirmed transactions soon
 * reaches the size networks relay, because one inscription nearly fills it.
 */
export const usable = (utxos: Utxo[]) => utxos.filter((u) => u.confirmed);
export const balanceOf = (utxos: Utxo[]) => ({ ready: sum(usable(utxos)), arriving: sum(utxos.filter((u) => !u.confirmed)) });

export class PocketTooSmall extends Error {
  constructor(readonly missing: bigint) {
    super(`there is not enough in your ${POCKET.name}.`);
  }
}

type Output = { address: string; value: bigint };

/** Inputs in the given order: inscriptions first, each followed by its own output, then money. */
function build(secret: Uint8Array, kept: Utxo[], coins: Utxo[], outputs: Output[], sign: boolean): SignedTx {
  const { money, keep } = keys(secret);
  const tx = new Transaction();
  const needed = outputs.reduce((n, o) => n + o.value, 0n);
  const all = [...kept.map((u) => ({ u, from: keep })), ...coins.map((u) => ({ u, from: money }))];
  for (const { u, from } of all) {
    tx.addInput({
      txid: u.txid,
      index: u.vout,
      // A draft may be short of money: it is only there to be measured.
      witnessUtxo: { script: from.pay.script, amount: sign ? u.value : u.value + needed },
      ...(from === keep ? { tapInternalKey: keep.pay.tapInternalKey } : {}),
      // Final: two payments from two tabs can't replace each other.
      sequence: 0xfffffffe,
    });
  }
  for (const o of outputs) tx.addOutputAddress(o.address, o.value, CHAIN.network);
  all.forEach(({ from }, i) => {
    if (sign) tx.signIdx(from.key, i);
    // Unsigned drafts have the size of the largest real one.
    else tx.updateInput(i, { finalScriptWitness: from === keep ? [new Uint8Array(64)] : [new Uint8Array(72), new Uint8Array(33)] }, true);
  });
  if (sign) tx.finalize();
  return { hex: hex.encode(tx.extract()), txid: tx.id, vsize: tx.vsize, fee: sum(kept) + sum(coins) - needed };
}

/** Pay the outputs from as few coins as possible. What is left returns to the pocket. */
function spend(p: Pocket, kept: Utxo[], coins: Utxo[], outputs: Output[], feeRate: number): SignedTx {
  const secret = hex.decode(p.secret);
  const rate = Math.max(CHAIN.minFeeRate, feeRate);
  const needed = outputs.reduce((n, o) => n + o.value, 0n);
  const fee = (used: Utxo[], outs: Output[]) => BigInt(Math.ceil(build(secret, kept, used, outs, false).vsize * rate));
  const sorted = usable(coins).sort((a, b) => (a.value === b.value ? (a.txid < b.txid ? -1 : 1) : a.value > b.value ? -1 : 1));
  const used: Utxo[] = [];
  let missing = 0n;
  // The first round only measures what a pocket without any money lacks.
  const probe: Utxo = { txid: '00'.repeat(32), vout: 0, value: 0n };
  missing = needed + fee([probe], outputs) - sum(kept);
  for (const coin of sorted) {
    used.push(coin);
    missing = needed + fee(used, outputs) - sum(kept) - sum(used);
    if (missing > 0n) continue;
    const change = (value: bigint) => [...outputs, { address: p.address, value }];
    const left = sum(kept) + sum(used) - needed - fee(used, change(0n));
    return build(secret, kept, used, left >= CHAIN.dust ? change(left) : outputs, true);
  }
  throw new PocketTooSmall(missing);
}

/** Pay an exact amount to one address. */
export function payFromPocket(p: Pocket, coins: Utxo[], to: string, amount: bigint, feeRate: number): SignedTx {
  checkAddress('litecoin', to);
  return spend(p, [], coins, [{ address: to.trim(), value: amount }], feeRate);
}

/** Send all the money somewhere else. */
export function emptyPocket(p: Pocket, coins: Utxo[], to: string, feeRate: number): SignedTx {
  checkAddress('litecoin', to);
  const all = usable(coins);
  if (!all.length) throw new Error(`there is no money in your ${POCKET.name} that can be sent yet.`);
  const secret = hex.decode(p.secret);
  const out = (value: bigint) => [{ address: to.trim(), value }];
  const fee = BigInt(Math.ceil(build(secret, [], all, out(0n), false).vsize * Math.max(CHAIN.minFeeRate, feeRate)));
  const amount = sum(all) - fee;
  if (amount < CHAIN.dust) throw new Error('the amount is too small to send.');
  return build(secret, [], all, out(amount), true);
}

/**
 * Move inscriptions to another wallet; the money in the pocket pays the fee.
 * Every inscription keeps an output of its own with its full value, so none
 * can end up in another's or in the fee.
 */
export function moveKept(p: Pocket, kept: Utxo[], coins: Utxo[], to: string, feeRate: number): SignedTx {
  checkAddress('litecoin', to);
  if (!isTaproot('litecoin', to)) throw new Error('inscriptions need a taproot address (ltc1p…), or a wallet may spend them by accident.');
  const some = usable(kept).slice(0, MAX_MOVED);
  if (!some.length) throw new Error('there is no inscription that can be moved yet.');
  return spend(p, some, coins, some.map((u) => ({ address: to.trim(), value: u.value })), feeRate);
}

// --- Paying for something once --------------------------------------------------------

export interface PocketNet {
  payments(address: string): Promise<Utxo[]>;
  /** Everything that ever arrived, newest first. */
  received?(address: string): Promise<Received[]>;
  feeRate(): Promise<number>;
  broadcast(txHex: string): Promise<unknown>;
  /** Throws when the network can't be asked. */
  known(txid: string): Promise<boolean>;
}

/** Something that is paid from the pocket, and remembers how. */
export interface PaidOnce {
  address: string;
  pocketTx?: { txid: string; hex: string };
}

export const alreadyThere = (err: unknown) => /already in block ?chain|already-in-mempool|already-known|already in utxo set/i.test((err as Error).message);
/** Its coins went elsewhere, so it can never happen any more. */
export const impossible = (err: unknown) => /missing-?or-?spent|missing inputs|mempool-conflict/i.test((err as Error).message);

/**
 * Pay a job from the pocket, never twice. The transaction is saved before it
 * is sent, and sent again as it is until the network has it. Only when its
 * coins are gone, so that it can't happen any more, is a new one made.
 */
export async function payOnce(net: PocketNet, p: Pocket, job: PaidOnce, amount: bigint, save: () => void): Promise<void> {
  if (job.pocketTx) {
    if (await net.known(job.pocketTx.txid)) return;
    try {
      await net.broadcast(job.pocketTx.hex);
      return;
    } catch (err) {
      if (alreadyThere(err)) return;
      if (!impossible(err)) throw err;
      job.pocketTx = undefined;
      save();
    }
  }
  const [coins, rate] = await Promise.all([net.payments(p.address), net.feeRate()]);
  const { txid, hex } = payFromPocket(p, coins, job.address, amount, rate);
  job.pocketTx = { txid, hex };
  save();
  await net.broadcast(hex).catch((err: unknown) => {
    if (!alreadyThere(err)) throw err;
  });
}

// --- In this browser -----------------------------------------------------------------------

export function loadPocket(): Pocket | null {
  try {
    return pocketFrom(JSON.parse(localStorage.getItem(KEY) ?? 'null'));
  } catch {
    return null;
  }
}

/** False when the browser would not keep it: the backup file is then the only copy. */
export function savePocket(p: Pocket): boolean {
  const now = loadPocket();
  // Another tab may have made one meanwhile. Its key must never be written over.
  if (now && now.secret !== p.secret) throw new Error(`there is another ${POCKET.name} in this browser already. empty and remove it first.`);
  try {
    localStorage.setItem(KEY, JSON.stringify(p));
  } catch {
    return false;
  }
  announce();
  return true;
}

export function forgetPocket() {
  localStorage.removeItem(KEY);
  announce();
}

/** Only a complete pocket whose addresses belong to its key. */
function pocketFrom(x: unknown): Pocket | null {
  const p = x as Partial<Pocket> | null;
  if (!p || p.app !== 'perm-pocket' || p.v !== 1 || !/^[0-9a-f]{64}$/.test(p.secret ?? '') || typeof p.createdAt !== 'string') return null;
  const { money, keep } = keys(hex.decode(p.secret!));
  if (p.address !== money.pay.address || p.keep !== keep.pay.address) return null;
  return { v: 1, app: 'perm-pocket', secret: p.secret!, address: p.address!, keep: p.keep!, createdAt: p.createdAt, backedUp: p.backedUp === true, ...(typeof p.wallet === 'string' ? { wallet: p.wallet } : {}), ...(typeof p.account === 'string' ? { account: p.account } : {}) };
}

export const pocketFileName = (p: Pocket) => `perm-${POCKET.name}-${p.address.slice(-6)}-backup.json`;

export const pocketFile = (p: Pocket) =>
  JSON.stringify(
    {
      ...p,
      backedUp: true,
      wallet: undefined,
      account: undefined,
      note: `Backup of a PERM ${POCKET.name}. Open the ${POCKET.name} page on perm.cx and choose "open a backup file". Whoever has this file can spend the Litecoin at ${p.address} and move the inscriptions at ${p.keep}: keep it private.`,
    },
    null,
    2,
  );

export function parsePocket(text: string): Pocket {
  let found: Pocket | null = null;
  try {
    found = pocketFrom(JSON.parse(text));
  } catch {
    // Not JSON at all: same answer.
  }
  if (!found) throw new Error(`this is not a backup of a ${POCKET.name}, or it is damaged.`);
  return { ...found, backedUp: true };
}
