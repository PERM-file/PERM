import { ed25519 } from '@noble/curves/ed25519.js';
import { base58, hex } from '@scure/base';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { lamportsFor, litoshisFor, loadSwap, lookAtSwap, markSeen, solTransfer, startSwap, type SolanaWallet, type SwapNet, type SwapOffer } from '../src/index';

const store = new Map<string, string>();
vi.stubGlobal('localStorage', {
  getItem: (k: string) => store.get(k) ?? null,
  setItem: (k: string, v: string) => void store.set(k, v),
  removeItem: (k: string) => void store.delete(k),
});
beforeEach(() => store.clear());

const payer = ed25519.getPublicKey(new Uint8Array(32).fill(9));
const deposit = base58.encode(ed25519.getPublicKey(new Uint8Array(32).fill(8)));
const blockhash = base58.encode(new Uint8Array(32).fill(7));
const to = 'ltc1qwzpyg3zwx4euly5qavcu757qju427m0e9g8ukh';
const offer: SwapOffer = { rate: 1.6, min: '25000000', max: '40000000000', service: 'Swap', terms: 'https://x' };

const net = (changes = {}) => ({
  offer: async () => offer,
  order: vi.fn(async () => ({ id: 'order1', deposit, min: '25000000', max: '40000000000', blockhash, page: 'https://x/order1', ...changes })),
  status: vi.fn(async () => ({ state: 'done' as const, payout: 'ab', received: '9' })),
}) satisfies SwapNet;
const wallet = (send?: (t: Uint8Array) => Promise<string>): SolanaWallet => ({
  name: 'Test',
  connect: async () => ({ publicKey: payer, sign: async () => new Uint8Array(64), ...(send ? { send } : {}) }),
});

describe('a swap', () => {
  it('writes one plain transfer', () => {
    const tx = solTransfer(payer, deposit, 60_000_000n, blockhash);
    expect(hex.encode(tx)).toBe(
      ['01', '00'.repeat(64), '010001', '03', hex.encode(payer), hex.encode(base58.decode(deposit)), '00'.repeat(32), '07'.repeat(32), '01', '02', '020001', '0c', '02000000', '0087930300000000'].join(''),
    );
    expect(() => solTransfer(payer, base58.encode(payer), 1n, blockhash)).toThrow();
    expect(() => solTransfer(payer, base58.encode(new Uint8Array(32)), 1n, blockhash)).toThrow();
    expect(() => solTransfer(payer, 'abc', 1n, blockhash)).toThrow();
    expect(() => solTransfer(payer, deposit, 0n, blockhash)).toThrow();
  });

  it('turns dollars into SOL and back', () => {
    const v = lamportsFor(5, offer, 80);
    expect(v).toBe(39_100_000n);
    expect((Number(litoshisFor(v, offer)) / 1e8) * 80).toBeCloseTo(5, 1);
  });

  it('is remembered before the wallet is asked', async () => {
    const n = net();
    const swap = await startSwap(n, wallet(async () => (expect(loadSwap(to)).toMatchObject({ id: 'order1', state: 'waiting' }), 'sig')), to, 60_000_000n, 'Swap');
    expect(swap.signature).toBe('sig');
    expect(n.order).toHaveBeenCalledWith({ to, from: base58.encode(payer), amount: '60000000' });
    expect((await lookAtSwap(n, loadSwap(to)!)).state).toBe('done');
    expect(loadSwap(to)).toMatchObject({ state: 'done', payout: 'ab', received: '9' });
    // Read, but never lost: the next one replaces it.
    markSeen(loadSwap(to)!);
    expect(loadSwap(to)).toMatchObject({ id: 'order1', seen: true });
    await startSwap(net(), wallet(async () => 'sig2'), to, 60_000_000n, 'Swap');
    expect(loadSwap(to)).toMatchObject({ signature: 'sig2', state: 'waiting' });
    expect(loadSwap(to)!.seen).toBeUndefined();
    expect(loadSwap('ltc1qother')).toBeNull();
  });

  it('is forgotten after a clear no, and kept when nobody knows', async () => {
    const no = Object.assign(new Error('User rejected the request.'), { code: 4001 });
    await expect(startSwap(net(), wallet(async () => Promise.reject(no)), to, 60_000_000n, 'Swap')).rejects.toThrow('nothing was paid');
    expect(loadSwap(to)).toBeNull();
    const lost = Object.assign(new Error('Transaction was rejected: timeout'), { code: -32000 });
    await expect(startSwap(net(), wallet(async () => Promise.reject(lost)), to, 60_000_000n, 'Swap')).rejects.toThrow('did not say whether it paid');
    expect(loadSwap(to)).toMatchObject({ id: 'order1', state: 'waiting' });
    // No second payment while the first may be on its way.
    const send = vi.fn(async () => 'sig');
    await expect(startSwap(net(), wallet(send), to, 60_000_000n, 'Swap')).rejects.toThrow('already');
    expect(send).not.toHaveBeenCalled();
  });

  it('asks for no payment outside the limits, or when it could not be remembered', async () => {
    const send = vi.fn(async () => 'sig');
    await expect(startSwap(net({ min: '70000000' }), wallet(send), to, 60_000_000n, 'Swap')).rejects.toThrow('limits');
    await expect(startSwap(net(), wallet(), to, 60_000_000n, 'Swap')).rejects.toThrow('another wallet');
    const full = vi.spyOn(localStorage, 'setItem').mockImplementation(() => { throw new Error('full'); });
    await expect(startSwap(net(), wallet(send), to, 60_000_000n, 'Swap')).rejects.toThrow('nothing was paid');
    full.mockRestore();
    expect(send).not.toHaveBeenCalled();
  });
});
