import { base58 } from '@scure/base';
import { solTransfer, type SolanaWallet } from './solana';

/**
 * Fills a pocket with SOL: a swap service takes the SOL and sends Litecoin to
 * the pocket. The visitor's wallet pays the service directly.
 *
 * A swap that was started is remembered before the wallet is asked, so that a
 * closed page never hides a payment and nobody pays twice by accident.
 */

export interface SwapOffer {
  /** Litecoin for one SOL. */
  rate: number;
  min: string;
  max: string;
  service: string;
  terms: string;
}

export interface SwapOrder {
  id: string;
  deposit: string;
  min: string;
  max: string;
  blockhash: string;
  page: string;
}

export type SwapState = 'waiting' | 'working' | 'done' | 'refund' | 'refunded' | 'expired';

export interface SwapProgress {
  state: SwapState;
  payout?: string;
  received?: string;
}

export interface SwapNet {
  offer(): Promise<SwapOffer>;
  order(input: { to: string; from: string; amount: string }): Promise<SwapOrder>;
  status(id: string): Promise<SwapProgress>;
}

export interface Swap {
  v: 1;
  id: string;
  /** The pocket that is being filled. */
  to: string;
  lamports: string;
  service: string;
  page: string;
  startedAt: string;
  /** The payment on Solana. Missing: the wallet was asked, and its answer is not known. */
  signature?: string;
  state: SwapState;
  /** The Litecoin transaction that paid the pocket. */
  payout?: string;
  /** Litoshis that were sent. */
  received?: string;
  /** The visitor has read how it ended. It is kept, so that the order can always be found again. */
  seen?: true;
}

/** Swaps through the site's own server, the same on both sites. */
export function swapNet(base = '/api/swap'): SwapNet {
  const ask = async <T>(path: string, body?: unknown): Promise<T> => {
    const res = await fetch(base + path, {
      ...(body === undefined ? {} : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
      signal: AbortSignal.timeout(40_000),
    }).catch(() => {
      throw new Error('the connection failed. nothing was paid. please try again.');
    });
    const json = (await res.json().catch(() => ({}))) as { error?: string };
    if (!res.ok) throw new Error(json.error ?? `the server answered ${res.status}. please try again.`);
    return json as T;
  };
  return {
    offer: () => ask('/offer'),
    order: (input) => ask('/order', input),
    status: (id) => ask('/status', { id }),
  };
}

/**
 * Only a clear no from the visitor. Anything else can also come from a payment
 * that was sent, and must not be forgotten.
 */
const saidNo = (err: unknown) => (err as { code?: number })?.code === 4001 || /user (rejected|declined|denied|cancell?ed)/i.test((err as Error)?.message ?? '');

const STORE = 'perm.swap.v1';

/** The last swap into this pocket, also after the page was closed. */
export function loadSwap(to: string): Swap | null {
  try {
    const s = JSON.parse(localStorage.getItem(STORE) ?? 'null') as Swap | null;
    return s?.v === 1 && s.to === to && typeof s.id === 'string' ? s : null;
  } catch {
    return null;
  }
}
const saveSwap = (s: Swap) => {
  localStorage.setItem(STORE, JSON.stringify(s));
  noteSwap(s);
};
export const forgetSwap = () => localStorage.removeItem(STORE);

// --- Past swaps ---------------------------------------------------------------------

const LOG = 'perm.swaps.v1';
const LOGGED = 50;

const readLog = (): Swap[] => {
  try {
    const all = JSON.parse(localStorage.getItem(LOG) ?? '[]') as Swap[];
    return Array.isArray(all) ? all.filter((s) => s?.v === 1 && typeof s.id === 'string' && typeof s.to === 'string' && /^\d+$/.test(s.lamports)) : [];
  } catch {
    return [];
  }
};
const writeLog = (all: Swap[]) => {
  try {
    localStorage.setItem(LOG, JSON.stringify(all.slice(0, LOGGED)));
  } catch {
    // Only the list of past swaps is missing one; the swap itself is kept above.
  }
};
const noteSwap = (s: Swap) => {
  const all = readLog();
  const at = all.findIndex((x) => x.id === s.id);
  writeLog(at < 0 ? [s, ...all] : all.map((x, i) => (i === at ? s : x)));
};

/** Every swap into this pocket that was started in this browser, newest first. */
export function pastSwaps(to: string): Swap[] {
  const all = readLog().filter((s) => s.to === to);
  const last = loadSwap(to);
  if (last && !all.some((s) => s.id === last.id)) all.push(last);
  return all.sort((a, b) => (a.startedAt < b.startedAt ? 1 : -1));
}

/** Ended, but its payment is not known: asked about once per visit. */
const unknownPayout = new Set<string>();

/** Asks how far the ones are that have not ended. Returns the same list as pastSwaps, up to date. */
export async function lookAtSwaps(net: SwapNet, to: string): Promise<Swap[]> {
  // The service allows a limited number of questions a minute.
  for (const s of pastSwaps(to).filter((x) => !swapEnded(x) || (x.state === 'done' && !x.payout && !unknownPayout.has(x.id))).slice(0, 3)) {
    if (swapEnded(s)) unknownPayout.add(s.id);
    await lookAtSwap(net, s).catch(() => {});
  }
  return pastSwaps(to);
}

/** The visitor has read how it ended. */
export function markSeen(s: Swap): Swap {
  const next: Swap = { ...s, seen: true };
  if (loadSwap(s.to)?.id === s.id) saveSwap(next);
  return next;
}

/** Nothing more happens to it. */
export const swapEnded = (s: Swap) => s.state === 'done' || s.state === 'refunded' || s.state === 'expired';

export const SOL = 1_000_000_000n;
export const formatSol = (lamports: bigint) => (Number(lamports) / 1e9).toFixed(4);

/** Dollars as lamports, using the service's rate and the price of Litecoin. */
export function lamportsFor(usd: number, offer: SwapOffer, usdPerCoin: number): bigint {
  // Steps of 0.0001 SOL, so that what is shown is what is paid.
  return BigInt(Math.ceil((usd / usdPerCoin / offer.rate) * 1e4)) * 100_000n;
}

/** About how much arrives, before the network fee of the payout. */
export const litoshisFor = (lamports: bigint, offer: SwapOffer) => BigInt(Math.floor((Number(lamports) / 1e9) * offer.rate * 1e8));

/** Makes the order and asks the wallet to pay it. */
export async function startSwap(net: SwapNet, wallet: SolanaWallet, to: string, lamports: bigint, service: string, now = () => new Date()): Promise<Swap> {
  const before = loadSwap(to);
  if (before && !swapEnded(before)) throw new Error('there is a swap on its way already.');
  const { publicKey, send } = await wallet.connect();
  if (!send) throw new Error(`${wallet.name} can't pay from this page. please use another wallet, or fill it with litecoin.`);
  const order = await net.order({ to, from: base58.encode(publicKey), amount: String(lamports) });
  if (lamports < BigInt(order.min) || lamports > BigInt(order.max)) {
    throw new Error(`${service} changed its limits: between ${formatSol(BigInt(order.min))} and ${formatSol(BigInt(order.max))} SOL. nothing was paid.`);
  }
  const transaction = solTransfer(publicKey, order.deposit, lamports, order.blockhash);
  const swap: Swap = { v: 1, id: order.id, to, lamports: String(lamports), service, page: order.page, startedAt: now().toISOString(), state: 'waiting' };
  try {
    saveSwap(swap);
  } catch {
    throw new Error('this browser does not let the page remember the swap. nothing was paid.');
  }
  try {
    swap.signature = await send(transaction);
  } catch (err) {
    if (saidNo(err)) {
      forgetSwap();
      writeLog(readLog().filter((s) => s.id !== swap.id));
      throw new Error('you declined in your wallet. nothing was paid.');
    }
    // It may have been sent all the same: the swap stays, and the service knows.
    throw new Error(`${wallet.name} did not say whether it paid: ${(err as Error)?.message || 'no reason given'}`);
  }
  saveSwap(swap);
  return swap;
}

/** Asks the service how far it is. */
export async function lookAtSwap(net: SwapNet, swap: Swap): Promise<Swap> {
  const { state, payout, received } = await net.status(swap.id);
  const next: Swap = { ...swap, state, ...(payout ? { payout } : {}), ...(received ? { received } : {}) };
  // Somebody may have put it away in another tab.
  if (loadSwap(swap.to)?.id === swap.id) saveSwap(next);
  else if (readLog().some((s) => s.id === swap.id)) noteSwap(next);
  return next;
}
