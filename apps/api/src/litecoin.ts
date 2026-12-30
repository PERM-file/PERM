import { arrivals, historyOf, type ExplorerTx } from '@perm/core';

/**
 * The Litecoin network, through public explorers. The wiki's browser asks this
 * server instead of an explorer, so an explorer learns neither the visitor's
 * address nor which site they are on. The main site asks the first explorer
 * itself, and comes here when that one is behind.
 *
 * An explorer can stop following the chain and still answer, with old
 * balances. So the heights of two of them are compared, and the one that is up
 * to date is used.
 */

const EXPLORER = 'https://litecoinspace.org/api';
const FALLBACK = 'https://litecoin.atomicwallet.io/api/v2';
const TIMEOUT_MS = 15_000;
const CACHE_MS = 60_000;
/** Blocks between two explorers that are normal, because one hears of them first. */
const APART = 2;
/** Litecoin finds a block every two and a half minutes. After this long without one, the explorer is stuck. */
const STUCK_MS = 90 * 60_000;

export class NetworkError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

export interface Conditions {
  /** Litoshis per vbyte for a confirmation within about half an hour. */
  feeRate: number;
  /** Null while no price is available; amounts are then shown in LTC only. */
  usd: number | null;
}

export interface Payment {
  txid: string;
  vout: number;
  value: number;
  confirmed: boolean;
}

/** Money that came to an address from outside, in one transaction. */
export interface Arrival {
  txid: string;
  value: number;
  confirmed: boolean;
  /** Time of its block, in milliseconds. */
  at?: number;
}

export interface Litecoin {
  conditions(): Promise<Conditions>;
  /** Whether the first explorer is behind or down, and another one answers instead. */
  behind(): Promise<boolean>;
  payments(address: string): Promise<Payment[]>;
  /** Newest first. */
  received(address: string): Promise<Arrival[]>;
  txHex(txid: string): Promise<string>;
  /** Null when the network does not know the transaction. */
  confirmed(txid: string): Promise<boolean | null>;
  broadcast(txHex: string): Promise<string>;
}

export const TXID = /^[0-9a-f]{64}$/;
export const ADDRESS = /^[a-zA-Z0-9]{20,100}$/;

/** What one explorer can do. */
interface Source {
  /** Newest block, and when it was found. */
  tip(): Promise<{ height: number; at: number }>;
  feeRate(): Promise<number>;
  payments(address: string): Promise<Payment[]>;
  /** Newest first. */
  received(address: string): Promise<Arrival[]>;
  txHex(txid: string): Promise<string>;
  confirmed(txid: string): Promise<boolean | null>;
  broadcast(txHex: string): Promise<string>;
}

async function ask(url: string, init?: RequestInit): Promise<string> {
  const res = await fetch(url, { ...init, signal: AbortSignal.timeout(TIMEOUT_MS) }).catch(() => {
    throw new NetworkError('the litecoin network does not answer', 502);
  });
  const text = (await res.text()).trim();
  if (!res.ok) throw new NetworkError(text.slice(0, 300) || `the litecoin network answered ${res.status}`, res.status);
  return text;
}

/** An explorer with the API of mempool.space. */
function mempool(api: string): Source {
  return {
    async tip() {
      const [b] = JSON.parse(await ask(`${api}/v1/blocks`)) as { height: number; timestamp: number }[];
      return { height: b!.height, at: b!.timestamp * 1000 };
    },
    async feeRate() {
      const { halfHourFee } = JSON.parse(await ask(`${api}/v1/fees/recommended`)) as { halfHourFee: number };
      if (!(halfHourFee > 0)) throw new NetworkError('no fee rate available', 502);
      return halfHourFee;
    },
    async payments(address) {
      const list = JSON.parse(await ask(`${api}/address/${address}/utxo`)) as (Omit<Payment, 'confirmed'> & { status?: { confirmed?: boolean } })[];
      return list.map(({ txid, vout, value, status }) => ({ txid, vout, value, confirmed: status?.confirmed === true }));
    },
    async received(address) {
      const txs = await historyOf(async (path) => JSON.parse(await ask(api + path)) as ExplorerTx[], address);
      return arrivals(txs, address).map((a) => ({ ...a, value: Number(a.value) }));
    },
    txHex: (txid) => ask(`${api}/tx/${txid}/hex`),
    async confirmed(txid) {
      try {
        if ((JSON.parse(await ask(`${api}/tx/${txid}/status`)) as { confirmed: boolean }).confirmed === true) return true;
        // An unknown transaction has the status "not confirmed" too: only this tells them apart.
        await ask(`${api}/tx/${txid}/hex`, { method: 'HEAD' });
        return false;
      } catch (err) {
        if (err instanceof NetworkError && err.status === 404) return null;
        throw err;
      }
    },
    broadcast: (txHex) => ask(`${api}/tx`, { method: 'POST', body: txHex }),
  };
}

/** An explorer with the API of Blockbook. */
function blockbook(api: string): Source {
  const json = async <T>(path: string, init?: RequestInit): Promise<T> => {
    try {
      return JSON.parse(await ask(api + path, init)) as T;
    } catch (err) {
      if (!(err instanceof NetworkError)) throw new NetworkError('the litecoin network answered with something unexpected', 502);
      // Its errors are wrapped, and an unknown transaction is a bad request here.
      let message = err.message;
      try {
        const { error } = JSON.parse(message) as { error: string | { message: string } };
        message = typeof error === 'string' ? error : error.message;
      } catch {
        // Not wrapped: shown as it is.
      }
      throw new NetworkError(message, /not found/i.test(message) ? 404 : err.status);
    }
  };
  type Tx = { hex?: string; confirmations?: number };
  return {
    async tip() {
      const { blockbook: b } = await json<{ blockbook: { bestHeight: number; lastBlockTime: string } }>('');
      return { height: b.bestHeight, at: Date.parse(b.lastBlockTime) };
    },
    async feeRate() {
      const perKb = Number((await json<{ result: string }>('/estimatefee/3')).result);
      if (!(perKb > 0)) throw new NetworkError('no fee rate available', 502);
      return Math.ceil(perKb * 1e7) / 100;
    },
    async payments(address) {
      const list = await json<{ txid: string; vout: number; value: string; confirmations?: number }[]>(`/utxo/${address}`);
      return list.map(({ txid, vout, value, confirmations }) => ({ txid, vout, value: Number(value), confirmed: (confirmations ?? 0) > 0 }));
    },
    async received(address) {
      type End = { addresses?: string[] | null; value?: string };
      type Listed = { txid: string; vin: End[]; vout: End[]; confirmations?: number; blockTime?: number };
      const { transactions = [] } = await json<{ transactions?: Listed[] }>(`/address/${address}?details=txs&pageSize=200`);
      const end = (e: End) => ({ scriptpubkey_address: e.addresses?.length === 1 ? e.addresses[0] : undefined, value: Number(e.value ?? 0) });
      const txs = transactions.map((t) => {
        const confirmed = (t.confirmations ?? 0) > 0;
        return {
          txid: t.txid,
          vin: t.vin.map((i) => ({ txid: '', vout: 0, prevout: end(i) })),
          vout: t.vout.map(end),
          status: { confirmed, ...(confirmed && t.blockTime ? { block_time: t.blockTime } : {}) },
        };
      });
      return arrivals(txs, address).map((a) => ({ ...a, value: Number(a.value) }));
    },
    async txHex(txid) {
      const { hex } = await json<Tx>(`/tx/${txid}`);
      if (!hex) throw new NetworkError('the litecoin network answered without the transaction', 502);
      return hex;
    },
    async confirmed(txid) {
      try {
        return ((await json<Tx>(`/tx/${txid}`)).confirmations ?? 0) > 0;
      } catch (err) {
        if (err instanceof NetworkError && err.status === 404) return null;
        throw err;
      }
    },
    broadcast: async (txHex) => (await json<{ result: string }>('/sendtx/', { method: 'POST', body: txHex })).result,
  };
}

/** Whether somebody else may be able to answer: the explorer itself has trouble, not the question. */
const itsFault = (err: unknown) => err instanceof NetworkError && (err.status >= 500 || err.status === 429 || err.status === 403);

/**
 * `api` is an explorer like mempool.space, `second` one like Blockbook, for
 * when the first is behind or down. The second is only a default for the
 * default: with an explorer of your own, name both or have one.
 */
export function litecoin(api = EXPLORER, second: string | null = api === EXPLORER ? FALLBACK : null): Litecoin {
  const first = mempool(api);
  const other = second ? blockbook(second) : null;

  let judged: { at: number; value: Promise<{ use: Source; behind: boolean }> } | null = null;
  async function judge() {
    const [a, b] = await Promise.all([first.tip().catch(() => null), other ? other.tip().catch(() => null) : null]);
    const stuck = (t: { at: number }) => Date.now() - t.at > STUCK_MS;
    if (other && b && !stuck(b) && (!a || a.height < b.height - APART)) {
      console.warn(`litecoin: the first explorer is ${a ? `${b.height - a.height} blocks behind` : 'down'}, using the second`);
      return { use: other, behind: true };
    }
    if (a && stuck(a)) {
      const hours = Math.floor((Date.now() - a.at) / 3_600_000);
      console.error(`litecoin: no explorer is up to date, the last block is ${hours} hours old`);
      throw new NetworkError(`the litecoin explorer is ${hours} ${hours === 1 ? 'hour' : 'hours'} behind, so new payments don't show yet. your money is safe on the blockchain.`, 503);
    }
    return { use: first, behind: false };
  }
  const source = () => {
    if (!judged || Date.now() - judged.at > CACHE_MS) judged = { at: Date.now(), value: judge() };
    return judged.value;
  };
  const via = async <T>(run: (s: Source) => Promise<T>): Promise<T> => {
    const { use, behind } = await source();
    try {
      return await run(use);
    } catch (err) {
      if (behind || !other || !itsFault(err)) throw err;
      // The first one just failed. The other may only step in when it follows the chain.
      const tip = await other.tip().catch(() => null);
      if (!tip || Date.now() - tip.at > STUCK_MS) throw err;
      return run(other);
    }
  };

  let cached: { at: number; value: Promise<Conditions> } | null = null;
  async function load(): Promise<Conditions> {
    const [fees, usd] = await Promise.all([
      via((s) => s.feeRate()),
      ask(`${api}/v1/prices`)
        .then((t) => (JSON.parse(t) as { USD: number }).USD)
        .catch(() => null),
    ]);
    return { feeRate: Math.max(1, fees), usd: usd && usd > 0 ? usd : null };
  }

  return {
    conditions() {
      if (!cached || Date.now() - cached.at > CACHE_MS) {
        const entry = { at: Date.now(), value: load() };
        cached = entry;
        entry.value.catch(() => {
          if (cached === entry) cached = null;
        });
      }
      return cached.value;
    },
    behind: async () => (await source()).behind,
    payments: (address) => via((s) => s.payments(address)),
    received: (address) => via((s) => s.received(address)),
    txHex: (txid) => via((s) => s.txHex(txid)),
    confirmed: (txid) => via((s) => s.confirmed(txid)),
    broadcast: (txHex) => via((s) => s.broadcast(txHex)),
  };
}

/** The explorers that the settings name. `LITECOIN_FALLBACK=off` leaves only the first. */
export const litecoinFromSettings = (env: Record<string, string | undefined>) =>
  litecoin(env.LITECOIN_API || undefined, env.LITECOIN_FALLBACK === 'off' ? null : env.LITECOIN_FALLBACK || undefined);
