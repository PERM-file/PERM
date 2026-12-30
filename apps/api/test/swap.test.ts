import { createPublicKey, generateKeyPairSync, verify } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { createApp } from '../src/app.js';
import { lamports, sideshift, solana, swapFromSettings, swapRoutes, type SwapService } from '../src/swap.js';

const POCKET = 'ltc1qwzpyg3zwx4euly5qavcu757qju427m0e9g8ukh';
const PAYER = 'So11111111111111111111111111111111111111112';
const DEPOSIT = 'SysvarRent111111111111111111111111111111111';
const HASH = 'HBzC7yMs3jDwHr2EExof98cKBL6qube2f3GDrRSvRLQq';

const pair = generateKeyPairSync('ed25519');
const secret = pair.privateKey.export({ format: 'der', type: 'pkcs8' }).subarray(-32).toString('hex');
const publicKey = createPublicKey(pair.privateKey);

const order = {
  id: 'abc123def456',
  depositAddress: DEPOSIT,
  settleAddress: POCKET,
  depositCoin: 'SOL',
  settleCoin: 'LTC',
  depositMin: '0.0251',
  depositMax: '40',
  expiresAt: '2027-01-05T00:00:00.000Z',
  status: 'waiting',
};

/** SideShift as its documents describe it, refusing every request that is not signed the right way. */
function stand(changes: Record<string, unknown> = {}, allowed = true) {
  const seen: { path: string; ip: string | null; body: string }[] = [];
  const ask = vi.fn(async (input: unknown, init?: RequestInit) => {
    const url = new URL(String(input));
    const h = new Headers(init?.headers);
    const body = (init?.body as string) ?? '';
    const path = url.pathname + url.search;
    const signed = Buffer.from(h.get('x-sideshift-timestamp') + init!.method! + path + body);
    if (!verify(null, signed, publicKey, Buffer.from(h.get('x-sideshift-signature')!, 'hex'))) return Response.json({ error: { code: 'UNAUTHORIZED' } }, { status: 401 });
    seen.push({ path, ip: h.get('x-user-ip'), body });
    if (path.endsWith('/permissions')) return Response.json({ createShift: allowed });
    if (path.includes('/pair/')) return Response.json({ min: '0.0251', max: '40', rate: '1.61' });
    return Response.json({ ...order, ...changes }, { status: init!.method === 'POST' ? 201 : 200 });
  });
  return { seen, service: sideshift('acc', secret, ask as unknown as typeof fetch) };
}
const chain = (balance = '9000000000') => ({ ready: vi.fn(async () => ({ blockhash: HASH, balance })) });

const post = (app: { request: ReturnType<typeof createApp>['request'] }, path: string, body: unknown, headers = {}) =>
  app.request(path, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) });
const ask = { to: POCKET, from: PAYER, amount: '60000000' };

describe('swapping SOL for litecoin', () => {
  it('reads amounts without rounding', () => {
    expect(lamports('0.0251')).toBe(25_100_000n);
    expect(lamports('40')).toBe(40_000_000_000n);
    expect(lamports('1.1234567899')).toBe(1_123_456_789n);
    for (const bad of ['', '-1', '1e9', 'x', 3, null]) expect(() => lamports(bad)).toThrow();
  });

  it('passes on the price, the visitor and nothing else', async () => {
    const { service, seen } = stand();
    const app = swapRoutes({ service, solana: chain(), trustedProxies: 1 });
    const res = await app.request('/offer', { headers: { 'x-forwarded-for': '6.6.6.6, 1.2.3.4' } });
    expect(await res.json()).toEqual({ rate: 1.61, min: '25100000', max: '40000000000', service: 'SideShift', terms: 'https://sideshift.ai/legal' });
    expect(seen[1]!.path).toContain('commissionRate=0');
    expect(seen.map((s) => s.ip)).toEqual(['1.2.3.4', '1.2.3.4']);
  });

  it('says so where the service is not allowed', async () => {
    const res = await swapRoutes({ service: stand({}, false).service, solana: chain() }).request('/offer');
    expect(res.status).toBe(403);
    expect((await res.json()).error).toContain('country');
  });

  it('makes an order that refunds the wallet that pays', async () => {
    const { service, seen } = stand();
    const res = await post(swapRoutes({ service, solana: chain() }), '/order', ask);
    expect(await res.json()).toMatchObject({ id: order.id, deposit: DEPOSIT, min: '25100000', blockhash: HASH, page: 'https://sideshift.ai/orders/abc123def456' });
    expect(JSON.parse(seen[0]!.body)).toEqual({
      settleAddress: POCKET, refundAddress: PAYER, depositCoin: 'SOL', depositNetwork: 'solana', settleCoin: 'LTC', settleNetwork: 'litecoin', affiliateId: 'acc', commissionRate: '0',
    });
  });

  it('never passes on an order for something else', async () => {
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => {});
    for (const wrong of [{ settleAddress: 'ltc1qother' }, { depositCoin: 'USDC' }, { settleCoin: 'BTC' }, { depositAddress: '0xabc' }, { depositMemo: '7' }, { id: '../x' }]) {
      const res = await post(swapRoutes({ service: stand(wrong).service, solana: chain() }), '/order', ask);
      expect(res.status).toBe(502);
      expect((await res.json()).error).toContain('nothing was paid');
    }
    // Addresses stay out of the log.
    expect(JSON.stringify(quiet.mock.calls)).not.toMatch(new RegExp(`${POCKET}|${PAYER}`));
    quiet.mockRestore();
  });

  it('makes no order for bad input or an empty wallet', async () => {
    const { service, seen } = stand();
    const app = swapRoutes({ service, solana: chain('60000000') });
    for (const bad of [{ to: 'ltc1p' }, { from: 'x' }, { amount: 5 }, { amount: '-1' }, { amount: '0' }]) expect((await post(app, '/order', { ...ask, ...bad })).status).toBe(400);
    expect((await post(app, '/order', ask)).status).toBe(409);
    expect(seen).toHaveLength(0);
  });

  it('knows every state, and takes a new one as work in progress', async () => {
    const now: Record<string, string> = { waiting: 'waiting', pending: 'working', processing: 'working', review: 'working', settling: 'working', settled: 'done', refund: 'refund', refunding: 'refund', refunded: 'refunded', expired: 'expired', multiple: 'working', constructor: 'working' };
    for (const [status, state] of Object.entries(now)) {
      const res = await post(swapRoutes({ service: stand({ status }).service, solana: chain() }), '/status', { id: order.id });
      expect(await res.json()).toEqual({ state });
    }
    const paid = { status: 'settled', settleHash: 'AB'.repeat(32), settleAmount: '0.23456789' };
    expect(await (await post(swapRoutes({ service: stand(paid).service, solana: chain() }), '/status', { id: order.id })).json()).toEqual({ state: 'done', payout: 'ab'.repeat(32), received: '23456789' });
    expect(await (await post(swapRoutes({ service: stand({ ...paid, status: 'refunded' }).service, solana: chain() }), '/status', { id: order.id })).json()).toEqual({ state: 'refunded' });
    expect((await post(swapRoutes({ service: stand().service, solana: chain() }), '/status', { id: '../account' })).status).toBe(400);
  });

  it('swaps back to SOL, with refunds to the pocket', async () => {
    const LTC_DEPOSIT = 'MKNDPJ3Ys73jXfNnk3Gg5zU6mHSzEQbCgu';
    const back = { depositAddress: LTC_DEPOSIT, settleAddress: PAYER, depositCoin: 'LTC', settleCoin: 'SOL', depositMin: '0.0757', depositMax: '744' };
    const { service, seen } = stand(back);
    const app = swapRoutes({ service, solana: chain() });
    expect(await (await app.request('/back/offer')).json()).toMatchObject({ rate: 1.61, min: '2510000', max: '4000000000' });
    expect(seen[1]!.path).toContain('/pair/ltc-litecoin/sol-solana?');
    const res = await post(app, '/back/order', { to: PAYER, from: POCKET });
    expect(await res.json()).toMatchObject({ id: order.id, deposit: LTC_DEPOSIT, min: '7570000', max: '74400000000', expiresAt: order.expiresAt });
    expect(JSON.parse(seen[2]!.body)).toEqual({
      settleAddress: PAYER, refundAddress: POCKET, depositCoin: 'LTC', depositNetwork: 'litecoin', settleCoin: 'SOL', settleNetwork: 'solana', affiliateId: 'acc', commissionRate: '0',
    });
    for (const bad of [{ to: POCKET, from: POCKET }, { to: PAYER, from: PAYER }, {}]) expect((await post(app, '/back/order', bad)).status).toBe(400);

    const signature = 'aB'.repeat(44);
    const done = swapRoutes({ service: stand({ ...back, status: 'settled', settleHash: signature, settleAmount: '0.081234567' }).service, solana: chain() });
    expect(await (await post(done, '/status', { id: order.id })).json()).toEqual({ state: 'done', payout: signature, received: '81234567' });

    const quiet = vi.spyOn(console, 'error').mockImplementation(() => {});
    for (const wrong of [{ depositAddress: DEPOSIT }, { settleAddress: DEPOSIT }, { depositCoin: 'SOL' }]) {
      expect((await post(swapRoutes({ service: stand({ ...back, ...wrong }).service, solana: chain() }), '/back/order', { to: PAYER, from: POCKET })).status).toBe(502);
    }
    quiet.mockRestore();
  });

  it('limits how many orders one visitor makes', async () => {
    const app = swapRoutes({ service: stand().service, solana: chain(), limits: { create: { max: 1, windowMs: 60_000 } } });
    expect((await post(app, '/order', ask)).status).toBe(200);
    expect((await post(app, '/order', ask)).status).toBe(429);
  });

  it('explains when solana does not answer', async () => {
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => {});
    const down = solana('https://rpc.test', (async () => new Response('no', { status: 503 })) as unknown as typeof fetch);
    const res = await post(swapRoutes({ service: stand().service, solana: down }), '/order', ask);
    expect((await res.json()).error).toContain('solana network does not answer');
    quiet.mockRestore();
  });

  it('is only there with the pocket and a key', async () => {
    const deps = { conditions: async () => null as never, submit: async () => null as never };
    const swap = { service: {} as SwapService, solana: chain() };
    const off = createApp(deps, { inscriptions: true, swap });
    expect((await (await off.request('/api/config')).json()).swap).toBe(false);
    expect((await off.request('/api/swap/offer')).status).toBe(404);
    const on = createApp(deps, { inscriptions: true, pocket: true, swap: { ...swap, service: stand().service } });
    expect((await (await on.request('/api/config')).json()).swap).toBe(true);
    expect((await on.request('/api/swap/offer')).status).toBe(200);
    expect(swapFromSettings({})).toEqual({ service: null });
    expect(swapFromSettings({ SIDESHIFT_ACCOUNT: 'acc' }).problem).toContain('SIDESHIFT_KEY');
    expect(swapFromSettings({ SIDESHIFT_KEY: secret }).problem).toContain('SIDESHIFT_ACCOUNT');
    expect(swapFromSettings({ SIDESHIFT_ACCOUNT: 'acc', SIDESHIFT_KEY: secret }).service?.name).toBe('SideShift');
  });
});
