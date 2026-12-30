import { createPrivateKey, createPublicKey, sign, type KeyObject } from 'node:crypto';
import { Hono, type Context } from 'hono';
import { clientIp, RateLimiter, rateLimit, type Limit } from './limits.js';

/**
 * SOL to Litecoin for filling a pocket, and back. A swap service receives the
 * visitor's coins and sends the others straight to the pocket or to a Solana
 * address. This server only passes the questions on, because the service wants
 * signed requests: no money and no key of a visitor ever comes through here.
 */

/** In: SOL becomes Litecoin in the pocket. Out: the pocket's Litecoin becomes SOL. */
export type Direction = 'in' | 'out';

export interface SwapOffer {
  /** Coins that arrive for one coin paid, before the network fee of the payout. */
  rate: number;
  /** Smallest and largest payment, in the smallest unit of the coin that is paid. */
  min: string;
  max: string;
}

export interface SwapOrder {
  id: string;
  /** Where the payment goes. */
  deposit: string;
  min: string;
  max: string;
  expiresAt: string;
}

/** How far an order is, and what was sent to the visitor once that happened. */
export interface SwapProgress {
  state: SwapState;
  /** The transaction that paid the visitor. */
  payout?: string;
  /** Litoshis or lamports. */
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
  offer(ip: string, direction?: Direction): Promise<SwapOffer | null>;
  create(order: { to: string; refund: string }, ip: string, direction?: Direction): Promise<SwapOrder>;
  status(id: string, ip: string): Promise<SwapProgress>;
}

export class SwapError extends Error {}

const DECIMAL = /^\d{1,12}(\.\d{1,18})?$/;
const SOLANA_ADDRESS = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
const POCKET_ADDRESS = /^ltc1q[02-9ac-hj-np-z]{38}$/;
/** Everything a wallet can pay, except private MWEB addresses. */
const LITECOIN_ADDRESS = /^(ltc1[02-9ac-hj-np-z]{39,59}|[LM][1-9A-HJ-NP-Za-km-z]{25,34})$/;
const ORDER_ID = /^[\w-]{6,64}$/;

/** SOL as text to lamports, without rounding errors. */
export function lamports(sol: unknown): bigint {
  if (typeof sol !== 'string' || !DECIMAL.test(sol)) throw new SwapError('the swap service sent an amount that makes no sense');
  const [whole, part = ''] = sol.split('.');
  return BigInt(whole!) * 1_000_000_000n + BigInt(part.slice(0, 9).padEnd(9, '0'));
}

/** Litecoin as text to litoshis. */
const litoshis = (ltc: unknown) => String(lamports(ltc) / 10n);

/** The two coins: their names at SideShift, their smallest unit, and what their addresses and transactions look like. */
const COINS = {
  SOL: { network: 'solana', smallest: (v: unknown) => lamports(v).toString(), address: SOLANA_ADDRESS, txid: /^[1-9A-HJ-NP-Za-km-z]{64,88}$/ },
  LTC: { network: 'litecoin', smallest: litoshis, address: LITECOIN_ADDRESS, txid: /^[0-9a-f]{64}$/i },
} as const;
const WAY = { in: ['SOL', 'LTC'], out: ['LTC', 'SOL'] } as const satisfies Record<Direction, readonly [keyof typeof COINS, keyof typeof COINS]>;
const pairName = (coin: keyof typeof COINS) => `${coin.toLowerCase()}-${COINS[coin].network}`;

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
    async offer(ip, direction = 'in') {
      const [pay, get] = WAY[direction];
      const { createShift } = await call('GET', '/permissions', ip);
      if (createShift !== true) return null;
      const pair = await call('GET', `/pair/${pairName(pay)}/${pairName(get)}?affiliateId=${encodeURIComponent(account)}&commissionRate=0`, ip);
      const rate = Number(pair.rate);
      if (!(rate > 0) || !Number.isFinite(rate)) throw new SwapError(`${name} has no price right now. please try again later.`);
      return { rate, min: COINS[pay].smallest(pair.min), max: COINS[pay].smallest(pair.max) };
    },
    async create({ to, refund }, ip, direction = 'in') {
      const [pay, get] = WAY[direction];
      const made = await call('POST', '/shifts/variable', ip, {
        settleAddress: to,
        refundAddress: refund,
        depositCoin: pay,
        depositNetwork: COINS[pay].network,
        settleCoin: get,
        settleNetwork: COINS[get].network,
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
        COINS[pay].address.test(depositAddress) &&
        settleAddress === to &&
        depositCoin === pay &&
        settleCoin === get &&
        !made.depositMemo;
      if (!right) {
        console.error(`swap: ${name} made an order that is not the one asked for`);
        throw new SwapError(`${name} answered with something unexpected. nothing was paid.`);
      }
      return {
        id,
        deposit: depositAddress,
        min: COINS[pay].smallest(made.depositMin),
        max: COINS[pay].smallest(made.depositMax),
        expiresAt: typeof expiresAt === 'string' ? expiresAt : '',
      };
    },
    async status(id, ip) {
      const { status, settleHash, settleAmount, settleCoin } = await call('GET', `/shifts/${encodeURIComponent(id)}`, ip);
      // Everything else is a step in between, or something a person looks at.
      const state = STATES.get(String(status)) ?? 'working';
      // For a refund the same fields are about the coins that went back.
      if (state !== 'done') return { state };
      const got = settleCoin === 'SOL' ? COINS.SOL : COINS.LTC;
      return {
        state,
        ...(typeof settleHash === 'string' && got.txid.test(settleHash) ? { payout: got === COINS.LTC ? settleHash.toLowerCase() : settleHash } : {}),
        ...(typeof settleAmount === 'string' && DECIMAL.test(settleAmount) ? { received: got.smallest(settleAmount) } : {}),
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

  const offers = limit(limits.offer);
  const offer = async (c: Context, direction: Direction, instead: string) => {
    const now = await service.offer(clientIp(c, trustedProxies), direction);
    if (!now) return c.json({ error: `${service.name} does not serve your country. ${instead}`, blocked: true }, 403);
    return c.json({ ...now, service: service.name, terms: service.terms });
  };
  app.get('/offer', offers, (c) => offer(c, 'in', 'you can still fill it with litecoin.'));
  app.get('/back/offer', offers, (c) => offer(c, 'out', 'you can still send it to a litecoin address.'));

  const creates = limit(limits.create, limits.createAll);
  app.post('/order', creates, async (c) => {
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

  app.post('/back/order', creates, async (c) => {
    const { to, from } = (await c.req.json().catch(() => null)) ?? {};
    if (typeof to !== 'string' || !SOLANA_ADDRESS.test(to)) return c.json({ error: 'this is not a solana address' }, 400);
    if (typeof from !== 'string' || !POCKET_ADDRESS.test(from)) return c.json({ error: 'this is not the address of a pocket' }, 400);
    // Refunds go back to the pocket.
    const order = await service.create({ to, refund: from }, clientIp(c, trustedProxies), 'out');
    return c.json({ ...order, page: service.orderPage(order.id) });
  });

  app.post('/status', limit(limits.status), async (c) => {
    const { id } = (await c.req.json().catch(() => null)) ?? {};
    if (typeof id !== 'string' || !ORDER_ID.test(id)) return c.json({ error: 'this is not an order' }, 400);
    return c.json(await service.status(id, clientIp(c, trustedProxies)));
  });

  return app;
}
