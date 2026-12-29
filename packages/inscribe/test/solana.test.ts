import { ed25519 } from '@noble/curves/ed25519.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { hex } from '@scure/base';
import { describe, expect, it, vi } from 'vitest';
import { keyFromSignature, keyFromWallet, newPocket, POCKET_MESSAGE, UnsuitableWallet, type SolanaWallet } from '../src/index';

const secret = new Uint8Array(32).fill(9);
const wallet = (sign = async (m: Uint8Array) => ed25519.sign(m, secret)): SolanaWallet => ({
  name: 'Test',
  connect: async () => ({ publicKey: ed25519.getPublicKey(secret), sign }),
});

describe('a pocket opened with a solana wallet', () => {
  it('always has the same key', async () => {
    // Fixed forever: a change here would lock people out of their pockets.
    expect(hex.encode(sha256(new TextEncoder().encode(POCKET_MESSAGE)))).toBe('898de6c7e3dd550c49d42007227c2a27633a2ef17320882ad8fc18f4f1e19799');
    const key = await keyFromWallet(wallet(), async () => false);
    expect(newPocket(key).address).toBe('ltc1qwzpyg3zwx4euly5qavcu757qju427m0e9g8ukh');
  });

  it('names no site in the message, so that it is the same on both', () => {
    expect(POCKET_MESSAGE).not.toMatch(/https?:|\w\.\w/);
  });

  it('signs twice for a new pocket and once for a known one', async () => {
    const sign = vi.fn(async (m: Uint8Array) => ed25519.sign(m, secret));
    await keyFromWallet(wallet(sign), async () => false);
    expect(sign).toHaveBeenCalledTimes(2);
    await keyFromWallet(wallet(sign), async () => true);
    expect(sign).toHaveBeenCalledTimes(3);
  });

  it('refuses wallets that could not open it again', async () => {
    const other = new TextEncoder().encode('something else');
    await expect(keyFromWallet(wallet(async () => ed25519.sign(other, secret)), async () => true)).rejects.toThrow(UnsuitableWallet);
    // Valid signatures that differ every time, as a wallet shared between several devices may give.
    let n = 1n;
    const L = ed25519.Point.Fn.ORDER;
    const { scalar, pointBytes } = ed25519.utils.getExtendedPublicKey(secret);
    const random = async (m: Uint8Array) => {
      const r = ++n;
      const R = ed25519.Point.BASE.multiply(r).toBytes();
      const { sha512 } = await import('@noble/hashes/sha2.js');
      const h = sha512(new Uint8Array([...R, ...pointBytes, ...m])).reduceRight((v, b) => (v << 8n) | BigInt(b), 0n);
      return new Uint8Array([...R, ...ed25519.Point.Fn.toBytes((r + (h % L) * scalar) % L)]);
    };
    await expect(keyFromWallet(wallet(random), async () => false)).rejects.toThrow('differently');
  });

  it('spreads any signature over valid keys', () => {
    const keys = [0, 1, 255].map((b) => hex.encode(keyFromSignature(new Uint8Array(64).fill(b))));
    expect(new Set(keys).size).toBe(3);
    for (const k of keys) expect(() => newPocket(hex.decode(k))).not.toThrow();
  });
});
