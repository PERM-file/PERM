import type { AssetSymbol, NetworkConditions, Tier } from '@inscribe/core';

/**
 * Fee and price oracles. Each source is fetched independently; when one
 * fails, its fallback is used and the response says so, so the studio can
 * warn that a price is an estimate rather than live.
 */

export type SourceName = 'bitcoin' | 'litecoin' | 'dogecoin' | 'bsv' | 'arweave' | 'ethereum' | 'usd';
export type SourceStatus = 'live' | 'fallback';

export interface ConditionsSnapshot {
  conditions: NetworkConditions;
  sources: Record<SourceName, SourceStatus>;
  fetchedAt: string;
}

const env = (name: string, fallback: string) => process.env[name] ?? fallback;

/**
 * Fallback values: placeholders used only when a live source is unreachable.
 * Prices here are NOT current market data; quotes built on them are flagged.
 */
export const FALLBACK: NetworkConditions = {
  bitcoin: { economy: 2, normal: 5, fast: 10 },
  litecoin: { economy: 1, normal: 2, fast: 4 },
  dogecoin: { koinuPerKb: Number(env('DOGE_KOINU_PER_KB', '1000000')) },
  bsv: { satPerKb: Number(env('BSV_SAT_PER_KB', '100')) },
  arweave: { wincPerGiB: 2_500_000_000_000n },
  ethereum: { gasPriceWei: 1_000_000_000n },
  usd: { BTC: 100_000, LTC: 100, DOGE: 0.2, BSV: 50, AR: 10, ETH: 4_000 },
};

const TIMEOUT_MS = 5_000;
const CACHE_MS = 30_000;
const GIB = 1 << 30;

async function getJson<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, { ...init, signal: AbortSignal.timeout(TIMEOUT_MS) });
  if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
  return (await res.json()) as T;
}

interface MempoolFees {
  fastestFee: number;
  halfHourFee: number;
  hourFee: number;
  economyFee: number;
}

/** mempool.space-compatible fee API; litecoinspace.org runs the same software. */
async function mempoolTiers(baseUrl: string): Promise<Record<Tier, number>> {
  const f = await getJson<MempoolFees>(`${baseUrl}/api/v1/fees/recommended`);
  const tiers = { economy: f.economyFee, normal: f.halfHourFee, fast: f.fastestFee };
  if (!Object.values(tiers).every((v) => Number.isFinite(v) && v > 0)) {
    throw new Error(`${baseUrl}: unexpected fee response`);
  }
  return tiers;
}

/** ArDrive Turbo price for one GiB, in winc. */
async function turboWincPerGiB(): Promise<bigint> {
  const r = await getJson<{ winc: string }>(`https://payment.ardrive.io/v1/price/bytes/${GIB}`);
  const winc = BigInt(r.winc);
  if (winc <= 0n) throw new Error('Turbo: non-positive price');
  return winc;
}

async function ethGasPrice(): Promise<bigint> {
  const r = await getJson<{ result?: string; error?: { message: string } }>(
    env('ETH_RPC_URL', 'https://ethereum-rpc.publicnode.com'),
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'eth_gasPrice', params: [] }),
    },
  );
  if (!r.result) throw new Error(`eth_gasPrice: ${r.error?.message ?? 'no result'}`);
  return BigInt(r.result);
}

const COINGECKO_IDS: Record<AssetSymbol, string> = {
  BTC: 'bitcoin',
  LTC: 'litecoin',
  DOGE: 'dogecoin',
  BSV: 'bitcoin-cash-sv',
  AR: 'arweave',
  ETH: 'ethereum',
};

async function usdPrices(): Promise<Record<AssetSymbol, number>> {
  const ids = Object.values(COINGECKO_IDS).join(',');
  const r = await getJson<Record<string, { usd?: number }>>(
    `https://api.coingecko.com/api/v3/simple/price?ids=${ids}&vs_currencies=usd`,
  );
  const out = {} as Record<AssetSymbol, number>;
  for (const [symbol, id] of Object.entries(COINGECKO_IDS) as [AssetSymbol, string][]) {
    const usd = r[id]?.usd;
    if (typeof usd !== 'number' || usd <= 0) throw new Error(`CoinGecko: no price for ${id}`);
    out[symbol] = usd;
  }
  return out;
}

async function settle<T>(
  p: Promise<T>,
  fallback: T,
  name: SourceName,
  sources: Record<SourceName, SourceStatus>,
): Promise<T> {
  try {
    const v = await p;
    sources[name] = 'live';
    return v;
  } catch (err) {
    console.warn(`[oracles] ${name} unavailable, using fallback: ${(err as Error).message}`);
    sources[name] = 'fallback';
    return fallback;
  }
}

export async function fetchConditions(): Promise<ConditionsSnapshot> {
  const sources = {
    // No public fee API is wired up for these yet; values come from config.
    dogecoin: 'fallback',
    bsv: 'fallback',
  } as Record<SourceName, SourceStatus>;

  const [bitcoin, litecoin, wincPerGiB, gasPriceWei, usd] = await Promise.all([
    settle(mempoolTiers('https://mempool.space'), FALLBACK.bitcoin, 'bitcoin', sources),
    settle(mempoolTiers('https://litecoinspace.org'), FALLBACK.litecoin, 'litecoin', sources),
    settle(turboWincPerGiB(), FALLBACK.arweave.wincPerGiB, 'arweave', sources),
    settle(ethGasPrice(), FALLBACK.ethereum.gasPriceWei, 'ethereum', sources),
    settle(usdPrices(), FALLBACK.usd, 'usd', sources),
  ]);

  return {
    conditions: {
      bitcoin,
      litecoin,
      dogecoin: FALLBACK.dogecoin,
      bsv: FALLBACK.bsv,
      arweave: { wincPerGiB },
      ethereum: { gasPriceWei },
      usd,
    },
    sources,
    fetchedAt: new Date().toISOString(),
  };
}

let cache: { at: number; value: Promise<ConditionsSnapshot> } | undefined;

/** Conditions refreshed at most every 30 seconds, shared by all requests. */
export function getConditions(now = Date.now()): Promise<ConditionsSnapshot> {
  if (!cache || now - cache.at > CACHE_MS) {
    const value = fetchConditions();
    cache = { at: now, value };
    value.catch(() => {
      cache = undefined;
    });
  }
  return cache.value;
}
