import { ed25519 } from '@noble/curves/ed25519.js';
import { base58, hex } from '@scure/base';
import { Transaction } from '@scure/btc-signer';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  CHAINS, dropBack, lamportsBack, lamportsFor, litoshisFor, loadBack, loadSwap, lookAtBack, lookAtSwap, markBackSeen, markSeen, newPocket, pageLink, solTransfer, startBack, startSwap,
  type PocketNet, type SolanaWallet, type SwapNet, type SwapOffer, type SwapProgress, type Utxo,
} from '../src/index';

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

const backOffer: SwapOffer = { rate: 0.66, min: '7500000', max: '70000000000', service: 'Swap', terms: 'https://x' };
const pocket = newPocket(new Uint8Array(32).fill(7));
const service = newPocket(new Uint8Array(32).fill(8));

const net = (changes = {}) => ({
  offer: async () => offer,
  order: vi.fn(async () => ({ id: 'order1', deposit, min: '25000000', max: '40000000000', blockhash, page: 'https://x/order1', ...changes })),
  status: vi.fn(async (): Promise<SwapProgress> => ({ state: 'done', payout: 'ab', received: '9' })),
  offerBack: async () => backOffer,
  orderBack: vi.fn(async () => ({ id: 'back1', deposit: service.address, min: '7500000', max: '70000000000', page: 'https://x/back1', expiresAt: '2099-01-01T00:00:00.000Z', ...changes })),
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

describe('a swap back to SOL', () => {
  const sol = base58.encode(payer);
  const coin = (value: bigint, n = 1): Utxo => ({ txid: String(n).repeat(64), vout: 0, value, confirmed: true });
  const chain = (changes: Partial<Pick<PocketNet, 'known' | 'broadcast'>> = {}) => ({
    payments: vi.fn(async () => [coin(9_000_000n), coin(4_000_000n, 2)]),
    feeRate: async () => 2,
    known: vi.fn(changes.known ?? (async () => false)),
    broadcast: vi.fn(changes.broadcast ?? (async (_: string): Promise<unknown> => 'ok')),
  });
  const outputs = (txHex: string) => {
    const tx = Transaction.fromRaw(hex.decode(txHex));
    return Array.from({ length: tx.outputsLength }, (_, i) => [tx.getOutputAddress(i, CHAINS.litecoin.network), tx.getOutput(i).amount] as const);
  };

  it('sends everything to the order, remembered before it is sent', async () => {
    const n = net();
    const c = chain();
    c.broadcast.mockImplementation(async () => expect(loadBack(pocket.address)).toMatchObject({ id: 'back1', state: 'waiting', hex: expect.any(String) }));
    const s = await startBack(n, c, pocket, ` ${sol} `, 'all', backOffer);
    expect(n.orderBack).toHaveBeenCalledWith({ to: sol, from: pocket.address });
    const sent = outputs(c.broadcast.mock.calls[0]![0]);
    expect(sent).toEqual([[service.address, BigInt(s.litoshis)]]);
    expect(s.hex).toBeUndefined();
    expect(Number(lamportsBack(BigInt(s.litoshis), backOffer)) / 1e9).toBeCloseTo(0.13 * 0.66, 3);
    n.status.mockResolvedValue({ state: 'done', payout: 'sig', received: '80000000' });
    expect(await lookAtBack(n, c, loadBack(pocket.address)!)).toMatchObject({ state: 'done', payout: 'sig', received: '80000000' });
    markBackSeen(loadBack(pocket.address)!);
    expect(loadBack(pocket.address)).toMatchObject({ id: 'back1', seen: true });
    expect(loadBack(service.address)).toBeNull();
  });

  it('only links to pages of the web', () => {
    expect(pageLink('https://sideshift.ai/orders/abc-123_X')).toBe('https://sideshift.ai/orders/abc-123_X');
    expect(pageLink('https://x/"><b>')).toBe('https://x/%22%3E%3Cb%3E');
    for (const bad of ['javascript:alert(1)', 'http://x', '//x', '']) expect(pageLink(bad)).toBeNull();
  });

  it('sends an exact amount and keeps the rest', async () => {
    const c = chain();
    await startBack(net(), c, pocket, sol, 8_000_000n, backOffer);
    const sent = outputs(c.broadcast.mock.calls[0]![0]);
    expect(sent[0]).toEqual([service.address, 8_000_000n]);
    expect(sent[1]![0]).toBe(pocket.address);
  });

  it('sends the very same payment again until the network has it', async () => {
    const n = net();
    const c = chain({ broadcast: async () => Promise.reject(new Error('the connection failed')) });
    const s = await startBack(n, c, pocket, sol, 'all', backOffer);
    expect(s.hex).toBeTruthy();
    // A second one can't be started meanwhile.
    await expect(startBack(n, c, pocket, sol, 'all', backOffer)).rejects.toThrow('already');
    expect((await lookAtBack(n, c, s)).hex).toBe(s.hex);
    expect(n.status).not.toHaveBeenCalled();
    const fine = chain();
    n.status.mockResolvedValue({ state: 'waiting' });
    expect((await lookAtBack(n, fine, s)).hex).toBeUndefined();
    expect(fine.broadcast).toHaveBeenCalledExactlyOnceWith(s.hex);
  });

  it('never pays an order that is about to end, and can be cancelled only before it is sent', async () => {
    const off = chain({ broadcast: async () => Promise.reject(new Error('offline')) });
    const s = await startBack(net(), off, pocket, sol, 'all', backOffer);
    const c = chain();
    expect(await lookAtBack(net(), c, { ...s, expiresAt: new Date(Date.now() + 60_000).toISOString() })).toMatchObject({ state: 'expired' });
    expect(c.broadcast).not.toHaveBeenCalled();
    expect(await dropBack(chain({ known: async () => true }), s)).toMatchObject({ state: 'waiting' });
    expect(loadBack(pocket.address)!.hex).toBeUndefined();
    expect(await dropBack(chain(), s)).toMatchObject({ state: 'expired', hex: s.hex });
    await startBack(net({ id: 'back2' }), chain(), pocket, sol, 'all', backOffer);
    expect(loadBack(pocket.address)).toMatchObject({ id: 'back2', state: 'waiting' });
  });

  it('sends nothing for a wrong address, a wrong order or outside the limits', async () => {
    const c = chain();
    // Not an address, a litecoin one, the system program, and a program's account.
    const program = Array.from({ length: 50 }, (_, i) => new Uint8Array(32).fill(i + 1)).find((b) => { try { ed25519.Point.fromBytes(b); return false; } catch { return true; } })!;
    for (const bad of ['', 'x', pocket.address, '1'.repeat(32), base58.encode(program)]) {
      const n = net();
      await expect(startBack(n, c, pocket, bad, 'all', backOffer)).rejects.toThrow('solana wallet');
      expect(n.orderBack).not.toHaveBeenCalled();
    }
    for (const wrong of [{ deposit: pocket.address }, { deposit: pocket.keep }, { deposit: sol }, { min: '20000000' }]) await expect(startBack(net(wrong), c, pocket, sol, 'all', backOffer)).rejects.toThrow();
    const n = net();
    await expect(startBack(n, c, pocket, sol, 1_000_000n, backOffer)).rejects.toThrow('at least');
    await expect(startBack(n, c, pocket, sol, 13_000_000n, backOffer)).rejects.toThrow('choose less');
    expect(n.orderBack).not.toHaveBeenCalled();
    const full = vi.spyOn(localStorage, 'setItem').mockImplementation(() => { throw new Error('full'); });
    await expect(startBack(net(), c, pocket, sol, 'all', backOffer)).rejects.toThrow('nothing was sent');
    full.mockRestore();
    expect(c.broadcast).not.toHaveBeenCalled();
    expect(loadBack(pocket.address)).toBeNull();
  });
});
