import { ed25519 } from '@noble/curves/ed25519.js';
import { hkdf } from '@noble/hashes/hkdf.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { secp256k1 } from '@noble/curves/secp256k1.js';
import { base58 } from '@scure/base';

/**
 * Opens a pocket with a Solana wallet. The wallet signs one fixed message, and
 * the pocket's key is made from that signature, so the same wallet opens the
 * same pocket on every device and no backup file is needed.
 *
 * The signature is as good as the key: it is used here and forgotten, never
 * stored, sent or logged.
 */

/** Never change this, not even a space: every pocket opened with a wallet depends on it. */
export const POCKET_MESSAGE = `Open my PERM pocket

This signature is the key to your pocket. It costs nothing and moves no money.

Only sign this on a PERM site you opened yourself. Any other site that asks for it can take everything in your pocket.

PERM pocket, version 1`;

export interface SolanaWallet {
  name: string;
  /** Whether it can send a payment from this page. */
  pays?: boolean;
  /** Asks the visitor to connect. Returns the account's public key, and a way to sign with it. */
  connect(): Promise<{
    publicKey: Uint8Array;
    sign(message: Uint8Array): Promise<Uint8Array>;
    /** Asks to send a transaction, and returns its id. Not every wallet can. */
    send?(transaction: Uint8Array): Promise<string>;
  }>;
}

/** The wallet can't be relied on to give the same key again. The backup file is the way then. */
export class UnsuitableWallet extends Error {}

/** A Solana address as its 32 bytes. */
export function solanaKey(address: string): Uint8Array {
  const bytes = base58.decode(address);
  if (bytes.length !== 32) throw new Error('this is not a solana address');
  return bytes;
}

/** One transfer of SOL, not signed yet: the whole transaction, byte by byte, and nothing else in it. */
export function solTransfer(from: Uint8Array, to: string, lamports: bigint, blockhash: string): Uint8Array {
  const receiver = solanaKey(to);
  const system = new Uint8Array(32);
  const same = (a: Uint8Array, b: Uint8Array) => a.every((v, i) => v === b[i]);
  if (from.length !== 32 || same(receiver, from) || same(receiver, system)) throw new Error('this address can not receive the payment');
  if (lamports <= 0n || lamports >= 1n << 64n) throw new Error('this is not an amount');
  const data = new DataView(new ArrayBuffer(12));
  data.setUint32(0, 2, true); // transfer
  data.setBigUint64(4, lamports, true);
  return Uint8Array.from([
    1, ...new Uint8Array(64), // one signature, still empty
    1, 0, 1, // one signer, who also pays the fee; the last account is only read
    3, ...from, ...receiver, ...system,
    ...solanaKey(blockhash),
    1, 2, 2, 0, 1, 12, ...new Uint8Array(data.buffer),
  ]);
}

/** 48 bytes, so that the reduction to a valid key favours none. */
export function keyFromSignature(signature: Uint8Array): Uint8Array {
  const text = (s: string) => new TextEncoder().encode(s);
  const bytes = hkdf(sha256, signature, text('perm-pocket-v1'), text('litecoin key'), 48);
  const n = secp256k1.Point.Fn.ORDER;
  const key = (bytes.reduce((v, b) => (v << 8n) | BigInt(b), 0n) % (n - 1n)) + 1n;
  return secp256k1.Point.Fn.toBytes(key);
}

/**
 * The key of the pocket that belongs to a wallet. `opened` says whether a
 * pocket was used before. If not, the wallet signs a second time: one that
 * signs differently each time could never open its pocket again.
 */
export async function keyFromWallet(wallet: SolanaWallet, opened: (key: Uint8Array) => Promise<boolean>): Promise<Uint8Array> {
  const { publicKey, sign } = await wallet.connect();
  const message = new TextEncoder().encode(POCKET_MESSAGE);
  const signed = async () => {
    const signature = await sign(message);
    // Some wallets sign something around the message, which another device may do differently.
    if (signature.length !== 64 || !ed25519.verify(signature, message, publicKey)) {
      throw new UnsuitableWallet(`${wallet.name} can't open a pocket with this account. please use a backup file instead.`);
    }
    return keyFromSignature(signature);
  };
  const key = await signed();
  if (await opened(key)) return key;
  const again = await signed();
  if (key.some((b, i) => b !== again[i])) {
    throw new UnsuitableWallet(`${wallet.name} signs differently each time, so it could not open your pocket again. please use a backup file instead.`);
  }
  return key;
}

// --- Finding wallets, by the Wallet Standard that Solana wallets follow --------------------

interface Account {
  publicKey: ArrayLike<number>;
  chains: readonly string[];
}
interface Standard {
  name: string;
  chains: readonly string[];
  accounts: readonly Account[];
  features: {
    'standard:connect'?: { connect(): Promise<{ accounts: readonly Account[] }> };
    'solana:signMessage'?: {
      signMessage(input: { account: Account; message: Uint8Array }): Promise<readonly { signature: Uint8Array }[]>;
    };
    'solana:signAndSendTransaction'?: {
      signAndSendTransaction(input: { account: Account; transaction: Uint8Array; chain: string }): Promise<readonly { signature: Uint8Array }[]>;
    };
  };
}

const found = new Set<Standard>();
const watching = new Set<() => void>();
let started = false;

function start() {
  if (started) return;
  started = true;
  const register = (...wallets: Standard[]) => {
    for (const w of wallets) found.add(w);
    for (const tell of watching) tell();
    return () => wallets.forEach((w) => found.delete(w));
  };
  const api = Object.freeze({ register });
  window.addEventListener('wallet-standard:register-wallet', (e) => (e as CustomEvent<(a: typeof api) => void>).detail(api));
  window.dispatchEvent(new CustomEvent('wallet-standard:app-ready', { detail: api }));
}

/** Tells when wallets show up; they may load after the page. Returns a function that stops it. */
export function watchSolanaWallets(tell: () => void): () => void {
  watching.add(tell);
  start();
  return () => void watching.delete(tell);
}

const onSolana = (x: { chains: readonly string[] }) => x.chains.some((c) => c.startsWith('solana:'));

/** Wallets in this browser that can sign a message with a Solana account. */
export function findSolanaWallets(): SolanaWallet[] {
  start();
  return [...found]
    .filter((w) => onSolana(w) && w.features['standard:connect'] && w.features['solana:signMessage'])
    .map((w) => ({
      name: w.name,
      pays: !!w.features['solana:signAndSendTransaction'],
      async connect() {
        const { accounts } = await w.features['standard:connect']!.connect();
        const account = accounts.find(onSolana) ?? w.accounts.find(onSolana);
        if (!account) throw new Error(`${w.name} did not share a solana account.`);
        return {
          publicKey: Uint8Array.from(account.publicKey),
          async sign(message) {
            const [out] = await w.features['solana:signMessage']!.signMessage({ account, message });
            if (!out) throw new Error(`${w.name} did not sign.`);
            return Uint8Array.from(out.signature);
          },
          ...(w.features['solana:signAndSendTransaction'] && {
            async send(transaction: Uint8Array) {
              const [out] = await w.features['solana:signAndSendTransaction']!.signAndSendTransaction({ account, transaction, chain: 'solana:mainnet' });
              if (!out) throw new Error(`${w.name} did not answer.`);
              return base58.encode(Uint8Array.from(out.signature));
            },
          }),
        };
      },
    }));
}
