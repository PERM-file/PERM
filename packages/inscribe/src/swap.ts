import { base58 } from '@scure/base';
import { ed25519 } from '@noble/curves/ed25519.js';
import { checkAddress, formatCoins, type SignedTx } from './ordinals';
import { alreadyThere, emptyPocket, impossible, payFromPocket, PocketTooSmall, usable, type Pocket, type PocketNet } from './pocket';
import { solanaKey, solTransfer, type SolanaWallet } from './solana';

/**
 * Fills a pocket with SOL: a swap service takes the SOL and sends Litecoin to
 * the pocket. The visitor's wallet pays the service directly. The way back,
 * from the pocket to a Solana address, is in the second half.
 *
 * A swap that was started is remembered before the wallet is asked, so that a
 * closed page never hides a payment and nobody pays twice by accident.
 */

export interface SwapOffer {
  /** Coins that arrive for one coin paid. */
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
  /** The same two for the way back, where the pocket pays. */
  offerBack(): Promise<SwapOffer>;
  orderBack(input: { to: string; from: string }): Promise<BackOrder>;
}

export type BackOrder = Omit<SwapOrder, 'blockhash'> & { expiresAt: string };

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
    offerBack: () => ask('/back/offer'),
    orderBack: (input) => ask('/back/order', input),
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

/** A page of the service as a link. Its scheme is fixed and every part encoded, so stored text can never become anything but a plain address. */
export function pageLink(page: string): string | null {
  if (!page.startsWith('https://')) return null;
  const parts = page.slice('https://'.length).split('/').map((part) => encodeURIComponent(part));
  return `https://${parts.join('/')}`;
}

/** Nothing more happens to it. */
export const swapEnded = (s: { state: SwapState }) => s.state === 'done' || s.state === 'refunded' || s.state === 'expired';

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

// --- Back to SOL -----------------------------------------------------------------------

/** Litecoin from the pocket that becomes SOL. The pocket pays, so no wallet is asked. */
export interface SwapBack {
  v: 1;
  id: string;
  /** The pocket that pays. Refunds return to it. */
  from: string;
  /** The Solana address that is paid. */
  to: string;
  litoshis: string;
  service: string;
  page: string;
  startedAt: string;
  expiresAt: string;
  /** The payment to the service. */
  txid: string;
  /** Kept until the network has it, to send the very same payment again. */
  hex?: string;
  state: SwapState;
  /** The Solana transaction that paid the visitor. */
  payout?: string;
  /** Lamports that were sent. */
  received?: string;
  seen?: true;
}

const BACK = 'perm.swapsback.v1';

const readBacks = (): SwapBack[] => {
  try {
    const all = JSON.parse(localStorage.getItem(BACK) ?? '[]') as SwapBack[];
    return Array.isArray(all) ? all.filter((s) => s?.v === 1 && typeof s.id === 'string' && typeof s.from === 'string' && typeof s.page === 'string' && /^\d+$/.test(s.litoshis)) : [];
  } catch {
    return [];
  }
};
const saveBack = (s: SwapBack): SwapBack => {
  const all = readBacks();
  const next = all.some((x) => x.id === s.id) ? all.map((x) => (x.id === s.id ? s : x)) : [s, ...all];
  localStorage.setItem(BACK, JSON.stringify(next.slice(0, LOGGED)));
  return s;
};

/** Every swap out of this pocket that was started in this browser, newest first. */
export const pastBacks = (from: string): SwapBack[] => readBacks().filter((s) => s.from === from);
export const loadBack = (from: string): SwapBack | null => pastBacks(from)[0] ?? null;

/** The visitor has read how it ended. */
export const markBackSeen = (s: SwapBack): SwapBack => saveBack({ ...s, seen: true });

/** Where SOL can be sent: a wallet's own address, not one of a program or token account. */
export function checkSolanaAddress(address: string): void {
  try {
    if (ed25519.Point.fromBytes(solanaKey(address.trim())).isSmallOrder()) throw new Error();
  } catch {
    throw new Error('this is not the address of a solana wallet. check it and paste it again.');
  }
}

/**
 * Makes the order and pays it from the pocket: an amount in litoshis, or
 * everything. The signed payment is remembered before it is sent, so that a
 * closed page or a lost answer never leaves the visitor guessing.
 */
export async function startBack(net: SwapNet, chain: PocketNet, p: Pocket, to: string, amount: bigint | 'all', offer: SwapOffer, now = () => new Date()): Promise<SwapBack> {
  const receiver = to.trim();
  checkSolanaAddress(receiver);
  const before = loadBack(p.address);
  if (before && !swapEnded(before)) throw new Error('there is a swap on its way already.');
  const [coins, rate] = await Promise.all([chain.payments(p.address), chain.feeRate()]);
  const ready = usable(coins).reduce((n, u) => n + u.value, 0n);
  const pay = (address: string): { tx: SignedTx; sent: bigint } => {
    if (amount === 'all') {
      const tx = emptyPocket(p, coins, address, rate);
      return { tx, sent: ready - tx.fee };
    }
    try {
      return { tx: payFromPocket(p, coins, address, amount, rate), sent: amount };
    } catch (err) {
      throw err instanceof PocketTooSmall ? new Error('there is not enough for this amount and the network fee. please choose less, or all of it.') : err;
    }
  };
  const within = (sent: bigint, limits: { min: string; max: string }) => {
    if (sent < BigInt(limits.min)) throw new Error(`${offer.service} takes at least ${formatCoins(BigInt(limits.min))} LTC. nothing was sent.`);
    if (sent > BigInt(limits.max)) throw new Error(`${offer.service} takes at most ${formatCoins(BigInt(limits.max))} LTC at once. nothing was sent.`);
  };
  // Tried on the pocket's own address first, so that no order is made that can't be paid.
  within(pay(p.address).sent, offer);
  const order = await net.orderBack({ to: receiver, from: p.address });
  checkAddress('litecoin', order.deposit);
  if (order.deposit === p.address || order.deposit === p.keep) throw new Error(`${offer.service} answered with something unexpected. nothing was sent.`);
  const { tx, sent } = pay(order.deposit);
  within(sent, order);
  const swap: SwapBack = {
    v: 1, id: order.id, from: p.address, to: receiver, litoshis: String(sent), service: offer.service, page: order.page,
    startedAt: now().toISOString(), expiresAt: order.expiresAt, txid: tx.txid, hex: tx.hex, state: 'waiting',
  };
  try {
    saveBack(swap);
  } catch {
    throw new Error('this browser does not let the page remember the swap. nothing was sent.');
  }
  return sendBack(chain, swap);
}

/** The service must still be waiting when the payment gets there. */
const LATE_MS = 60 * 60_000;

/** Sends the payment, or finds that the network has it. Never throws: without an answer it is tried again later. */
async function sendBack(chain: PocketNet, s: SwapBack, now = Date.now()): Promise<SwapBack> {
  const { hex, ...sent } = s;
  if (!hex) return s;
  try {
    if (await chain.known(s.txid)) return saveBack(sent);
    const until = Date.parse(s.expiresAt);
    if (until && now > until - LATE_MS) return saveBack({ ...s, state: 'expired' });
    await chain.broadcast(hex);
    return saveBack(sent);
  } catch (err) {
    if (alreadyThere(err)) return saveBack(sent);
    // Its coins went elsewhere: this payment can't happen any more.
    if (impossible(err)) return saveBack({ ...s, state: 'expired' });
    return s;
  }
}

/** Puts away a swap whose payment never reached the network. The money stays in the pocket. */
export async function dropBack(chain: PocketNet, s: SwapBack): Promise<SwapBack> {
  if (!s.hex) return s;
  if (await chain.known(s.txid)) return sendBack(chain, s);
  return saveBack({ ...s, state: 'expired' });
}

/** Sends the payment again if the network lacks it, and asks the service how far it is. */
export async function lookAtBack(net: SwapNet, chain: PocketNet, swap: SwapBack): Promise<SwapBack> {
  let s = swap;
  if (s.hex) {
    s = await sendBack(chain, s);
    // Not sent: the service can't know anything.
    if (s.hex) return s;
  }
  const { state, payout, received } = await net.status(s.id);
  // Another tab may have written meanwhile.
  const now = readBacks().find((x) => x.id === s.id) ?? s;
  return saveBack({ ...now, state, ...(payout ? { payout } : {}), ...(received ? { received } : {}) });
}

/** The same for the newest ones that have not ended. Returns the list, up to date. */
export async function lookAtBacks(net: SwapNet, chain: PocketNet, from: string): Promise<SwapBack[]> {
  for (const s of pastBacks(from).filter((x) => !swapEnded(x)).slice(0, 2)) await lookAtBack(net, chain, s).catch(() => {});
  return pastBacks(from);
}

/** What the visitor reads about it, the same on every page. */
export function backSays(s: SwapBack): string {
  const got = s.received ? `${formatSol(BigInt(s.received))} SOL` : 'the SOL';
  return {
    waiting: s.hex ? 'not sent yet, trying again' : `sent to ${s.service}, waiting for the next block`,
    working: `${s.service} is swapping it`,
    done: `became SOL, ${s.service} sent ${got}`,
    refund: `${s.service} could not swap it and is sending it back`,
    refunded: 'sent back to your pocket',
    expired: s.hex ? 'not sent, it stayed in your pocket' : `arrived too late, please ask ${s.service} about your order`,
  }[s.state];
}

/** About how much SOL arrives, before the network fee of the payout. */
export const lamportsBack = (litoshis: bigint, offer: SwapOffer) => BigInt(Math.floor(Number(litoshis) * 10 * offer.rate));
