import { createPrivateKey, createPublicKey, sign, type KeyObject } from 'node:crypto';
import { Hono } from 'hono';
import { clientIp, RateLimiter, rateLimit, type Limit } from './limits.js';

/**
 * SOL to Litecoin, for filling a pocket. A swap service receives the visitor's
 * SOL and sends Litecoin straight to the pocket. This server only passes the
 * questions on, because the service wants signed requests: no money and no key
 * of a visitor ever comes through here.
 */

export interface SwapOffer {
  /** Litecoin for one SOL, before the network fee of the payout. */
  rate: number;
  /** Smallest and largest amount, in lamports. */
  min: string;
  max: string;
}

export interface SwapOrder {
  id: string;
  /** Where the SOL goes. */
  deposit: string;
  min: string;
  max: string;
  expiresAt: string;
}

/** How far an order is, and what was sent to the pocket once that happened. */
export interface SwapProgress {
  state: SwapState;
  /** The Litecoin transaction. */
  payout?: string;
  /** Litoshis. */
  received?: string;
}

export type SwapState = 'waiting' | 'working' | 'done' | 'refund' | 'refunded' | 'expired';

/** One swap service. Another one takes its place by doing the same four things. */
export interface SwapService {
  name: string;
  terms: string;
  /** Page of the service where a visitor sees one order and gets help. */
  orderPage(id: string): string;
  /** Null when the service does not serve this visitor. */
  offer(ip: string): Promise<SwapOffer | null>;
  create(order: { to: string; refund: string }, ip: string): Promise<SwapOrder>;
  status(id: string, ip: string): Promise<SwapProgress>;
}

export class SwapError extends Error {}

const DECIMAL = /^\d{1,12}(\.\d{1,18})?$/;
const SOLANA_ADDRESS = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
const POCKET_ADDRESS = /^ltc1q[02-9ac-hj-np-z]{38}$/;
const ORDER_ID = /^[\w-]{6,64}$/;

/** SOL as text to lamports, without rounding errors. */
export function lamports(sol: unknown): bigint {
  if (typeof sol !== 'string' || !DECIMAL.test(sol)) throw new SwapError('the swap service sent an amount that makes no sense');
  const [whole, part = ''] = sol.split('.');
  return BigInt(whole!) * 1_000_000_000n + BigInt(part.slice(0, 9).padEnd(9, '0'));
}

/** Litecoin as text to litoshis. */
const litoshis = (ltc: string) => String(lamports(ltc) / 10n);

async function answer(name: string, res: Response): Promise<Record<string, unknown>> {
  const json = (await res.json().catch(() => null)) as Record<string, unknown> | null;
  if (!res.ok || !json || typeof json !== 'object') {
    // Its own words go to the log. They can name an address, so only the code is kept.
    const code = (json?.error as { code?: unknown } | undefined)?.code;
    console.error(`swap: ${name} answered ${res.status}${typeof code === 'string' ? ` ${code.slice(0, 40)}` : ''}`);
    throw new SwapError(`${name} could not do this right now. nothing was paid. please try again later.`);
  }
  return json;
}

// --- SideShift -------------------------------------------------------------------------

const STATES = new Map<string, SwapState>(Object.entries({
  waiting: 'waiting',
  settled: 'done',
  refund: 'refund',
  refunding: 'refund',
  refunded: 'refunded',
  expired: 'expired',
}));

/** An Ed25519 key from its 32 secret bytes, as Node wants it. */
const keyOf = (secret: string): KeyObject =>
  createPrivateKey({ key: Buffer.concat([Buffer.from('302e020100300506032b657004220420', 'hex'), Buffer.from(secret, 'hex')]), format: 'der', type: 'pkcs8' });

/** https://docs.sideshift.ai, version 2 with signed requests. */
export function sideshift(account: string, secret: string, ask: typeof fetch = fetch): SwapService {
  const name = 'SideShift';
  const key = keyOf(secret);
  const publicKey = createPublicKey(key).export({ format: 'der', type: 'spki' }).subarray(-32).toString('hex');

  const call = async (method: 'GET' | 'POST', path: string, ip: string, body?: unknown) => {
    const text = body === undefined ? '' : JSON.stringify(body);
    const at = String(Date.now());
    const full = `/api/v2${path}`;
    const res = await ask(`https://sideshift.ai${full}`, {
      method,
      headers: {
        ...(text ? { 'Content-Type': 'application/json' } : {}),
        // The service must know who it deals with, to leave out countries it does not serve.
        'x-user-ip': ip,
        'x-sideshift-key': publicKey,
        'x-sideshift-timestamp': at,
        'x-sideshift-signature': sign(null, Buffer.from(at + method + full + text), key).toString('hex'),
      },
      ...(text ? { body: text } : {}),
      signal: AbortSignal.timeout(15_000),
    }).catch(() => {
      throw new SwapError(`${name} does not answer. nothing was paid. please try again later.`);
    });
    return answer(name, res);
  };

  return {
    name,
    terms: 'https://sideshift.ai/legal',
    orderPage: (id) => `https://sideshift.ai/orders/${id}`,
    async offer(ip) {
      const { createShift } = await call('GET', '/permissions', ip);
      if (createShift !== true) return null;
      const pair = await call('GET', `/pair/sol-solana/ltc-litecoin?affiliateId=${encodeURIComponent(account)}&commissionRate=0`, ip);
      const rate = Number(pair.rate);
      if (!(rate > 0) || !Number.isFinite(rate)) throw new SwapError(`${name} has no price right now. please try again later.`);
      return { rate, min: lamports(pair.min).toString(), max: lamports(pair.max).toString() };
    },
    async create({ to, refund }, ip) {
      const made = await call('POST', '/shifts/variable', ip, {
        settleAddress: to,
        refundAddress: refund,
        depositCoin: 'SOL',
        depositNetwork: 'solana',
        settleCoin: 'LTC',
        settleNetwork: 'litecoin',
        affiliateId: account,
        // PERM earns nothing from a swap.
        commissionRate: '0',
      });
      const { id, depositAddress, settleAddress, depositCoin, settleCoin, expiresAt } = made;
      // Somebody is about to pay this: it has to be exactly what was asked for.
      const right =
        typeof id === 'string' &&
        ORDER_ID.test(id) &&
        typeof depositAddress === 'string' &&
        SOLANA_ADDRESS.test(depositAddress) &&
        settleAddress === to &&
        depositCoin === 'SOL' &&
        settleCoin === 'LTC' &&
        !made.depositMemo;
      if (!right) {
        console.error(`swap: ${name} made an order that is not the one asked for`);
        throw new SwapError(`${name} answered with something unexpected. nothing was paid.`);
      }
      return {
        id,
        deposit: depositAddress,
        min: lamports(made.depositMin).toString(),
        max: lamports(made.depositMax).toString(),
        expiresAt: typeof expiresAt === 'string' ? expiresAt : '',
      };
    },
    async status(id, ip) {
      const { status, settleHash, settleAmount } = await call('GET', `/shifts/${encodeURIComponent(id)}`, ip);
      // Everything else is a step in between, or something a person looks at.
      const state = STATES.get(String(status)) ?? 'working';
      // For a refund the same fields are about the SOL that went back.
      if (state !== 'done') return { state };
      return {
        state,
        ...(typeof settleHash === 'string' && /^[0-9a-f]{64}$/i.test(settleHash) ? { payout: settleHash.toLowerCase() } : {}),
        ...(typeof settleAmount === 'string' && DECIMAL.test(settleAmount) ? { received: litoshis(settleAmount) } : {}),
      };
    },
  };
}

/** The service that the settings name, or null: swapping is not offered then. */
export function swapFromSettings(env: Record<string, string | undefined>): { service: SwapService | null; problem?: string } {
  const account = env.SIDESHIFT_ACCOUNT?.trim();
  const secret = env.SIDESHIFT_KEY?.trim();
  if (!account && !secret) return { service: null };
  if (!account || !/^[\w-]{1,64}$/.test(account)) return { service: null, problem: 'SIDESHIFT_ACCOUNT is missing or not an account id' };
  if (!secret || !/^[0-9a-f]{64}$/i.test(secret)) return { service: null, problem: 'SIDESHIFT_KEY is missing or not 64 hex characters' };
  return { service: sideshift(account, secret) };
}

// --- Solana --------------------------------------------------------------------------------

export interface Solana {
  /** What a new transaction needs, and how much the visitor can spend. */
  ready(from: string): Promise<{ blockhash: string; balance: string }>;
}

export function solana(url = 'https://api.mainnet-beta.solana.com', ask: typeof fetch = fetch): Solana {
  const call = async (method: string, params: unknown[]) => {
    const res = await ask(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
      signal: AbortSignal.timeout(10_000),
    }).catch(() => null);
    const json = (await res?.json().catch(() => null)) as { result?: { value?: unknown } } | null | undefined;
    if (!res?.ok || json?.result?.value === undefined) {
      console.error(`swap: solana answered ${res?.status ?? 'nothing'} to ${method}`);
      throw new SwapError('the solana network does not answer. nothing was paid. please try again in a minute.');
    }
    return json.result.value;
  };
  return {
    async ready(from) {
      const [latest, balance] = await Promise.all([
        call('getLatestBlockhash', [{ commitment: 'confirmed' }]) as Promise<{ blockhash?: unknown }>,
        call('getBalance', [from, { commitment: 'confirmed' }]),
      ]);
      if (typeof latest?.blockhash !== 'string' || !SOLANA_ADDRESS.test(latest.blockhash) || !Number.isSafeInteger(balance)) {
        throw new SwapError('the solana network answered with something unexpected. nothing was paid.');
      }
      return { blockhash: latest.blockhash, balance: String(balance) };
    },
  };
}

// --- Routes ----------------------------------------------------------------------------------

/** Lamports a wallet needs besides the amount: its smallest balance that the network keeps, and fees. */
const KEPT_BACK = 1_000_000n;

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
export const SWAP_LIMITS = {
  offer: { max: 20, windowMs: MINUTE },
  create: { max: 10, windowMs: HOUR },
  createAll: { max: 500, windowMs: HOUR },
  status: { max: 40, windowMs: MINUTE },
} satisfies Record<string, Limit>;

export interface SwapOptions {
  service: SwapService;
  solana: Solana;
  trustedProxies?: number;
  limits?: Partial<Record<keyof typeof SWAP_LIMITS, Limit>>;
}

/** The same for both sites. Order ids travel in the body: whoever knows one can see the order, so none ends up in a log of addresses. */
export function swapRoutes({ service, solana, trustedProxies = 0, limits: changed }: SwapOptions): Hono {
  const limits = { ...SWAP_LIMITS, ...changed };
  const app = new Hono();
  const limit = (l: Limit, all?: Limit) =>
    rateLimit([{ limiter: new RateLimiter(l), scope: 'ip' }, ...(all ? [{ limiter: new RateLimiter(all), scope: 'global' as const }] : [])], trustedProxies);

  app.onError((err, c) => {
    if (err instanceof SwapError) return c.json({ error: err.message }, 502);
    console.error('swap:', (err as Error).name);
    return c.json({ error: 'the swap could not be prepared. nothing was paid.' }, 502);
  });

  app.get('/offer', limit(limits.offer), async (c) => {
    const offer = await service.offer(clientIp(c, trustedProxies));
    if (!offer) return c.json({ error: `${service.name} does not serve your country. you can still fill it with litecoin.`, blocked: true }, 403);
    return c.json({ ...offer, service: service.name, terms: service.terms });
  });

  app.post('/order', limit(limits.create, limits.createAll), async (c) => {
    const { to, from, amount } = (await c.req.json().catch(() => null)) ?? {};
    if (typeof to !== 'string' || !POCKET_ADDRESS.test(to)) return c.json({ error: 'this is not the address of a pocket' }, 400);
    if (typeof from !== 'string' || !SOLANA_ADDRESS.test(from)) return c.json({ error: 'this is not a solana address' }, 400);
    if (typeof amount !== 'string' || !/^[1-9]\d{0,14}$/.test(amount)) return c.json({ error: 'this is not an amount' }, 400);
    const { blockhash, balance } = await solana.ready(from);
    // Checked first, so that no order is made that can't be paid.
    if (BigInt(balance) < BigInt(amount) + KEPT_BACK) return c.json({ error: 'there is not enough SOL in this wallet. it also needs a little for the network. nothing was paid.' }, 409);
    // Refunds go back to the wallet that pays.
    const order = await service.create({ to, refund: from }, clientIp(c, trustedProxies));
    return c.json({ ...order, blockhash, page: service.orderPage(order.id) });
  });

  app.post('/status', limit(limits.status), async (c) => {
    const { id } = (await c.req.json().catch(() => null)) ?? {};
    if (typeof id !== 'string' || !ORDER_ID.test(id)) return c.json({ error: 'this is not an order' }, 400);
    return c.json(await service.status(id, clientIp(c, trustedProxies)));
  });

  return app;
}
