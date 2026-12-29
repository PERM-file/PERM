/**
 * The Litecoin network, through a public explorer. The browser asks this
 * server instead of the explorer, so the explorer learns neither the
 * visitor's address nor which site they are on.
 */

const EXPLORER = 'https://litecoinspace.org/api';
const TIMEOUT_MS = 15_000;
const CACHE_MS = 60_000;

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

export interface Litecoin {
  conditions(): Promise<Conditions>;
  payments(address: string): Promise<Payment[]>;
  txHex(txid: string): Promise<string>;
  /** Null when the network does not know the transaction. */
  confirmed(txid: string): Promise<boolean | null>;
  broadcast(txHex: string): Promise<string>;
}

export const TXID = /^[0-9a-f]{64}$/;
export const ADDRESS = /^[a-zA-Z0-9]{20,100}$/;

export function litecoin(api = EXPLORER): Litecoin {
  async function ask(path: string, init?: RequestInit): Promise<string> {
    const res = await fetch(api + path, { ...init, signal: AbortSignal.timeout(TIMEOUT_MS) });
    const text = (await res.text()).trim();
    if (!res.ok) throw new NetworkError(text.slice(0, 300) || `the litecoin network answered ${res.status}`, res.status);
    return text;
  }

  let cached: { at: number; value: Promise<Conditions> } | null = null;
  async function load(): Promise<Conditions> {
    const [fees, usd] = await Promise.all([
      ask('/v1/fees/recommended').then((t) => (JSON.parse(t) as { halfHourFee: number }).halfHourFee),
      ask('/v1/prices')
        .then((t) => (JSON.parse(t) as { USD: number }).USD)
        .catch(() => null),
    ]);
    if (!(fees > 0)) throw new NetworkError('no fee rate available', 502);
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
    async payments(address) {
      const list = JSON.parse(await ask(`/address/${address}/utxo`)) as (Omit<Payment, 'confirmed'> & { status?: { confirmed?: boolean } })[];
      return list.map(({ txid, vout, value, status }) => ({ txid, vout, value, confirmed: status?.confirmed === true }));
    },
    txHex: (txid) => ask(`/tx/${txid}/hex`),
    async confirmed(txid) {
      try {
        if ((JSON.parse(await ask(`/tx/${txid}/status`)) as { confirmed: boolean }).confirmed === true) return true;
        // An unknown transaction has the status "not confirmed" too: only this tells them apart.
        await ask(`/tx/${txid}/hex`, { method: 'HEAD' });
        return false;
      } catch (err) {
        if (err instanceof NetworkError && err.status === 404) return null;
        throw err;
      }
    },
    broadcast: (txHex) => ask('/tx', { method: 'POST', body: txHex }),
  };
}
