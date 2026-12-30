/** Money that arrived at an address in one transaction. */
export interface Received {
  txid: string;
  value: bigint;
  confirmed: boolean;
  /** Time of its block, in milliseconds. */
  at?: number;
}

/** A transaction as explorers with the Esplora interface describe it. */
export interface ExplorerTx {
  txid: string;
  vin: { txid: string; vout: number; prevout: { scriptpubkey_address?: string; value: number } | null }[];
  vout: { scriptpubkey_address?: string; value: number }[];
  status: { confirmed: boolean; block_time?: number };
}

/** What came from outside: a payment's own change is not money that arrived. */
export function arrivals(txs: ExplorerTx[], address: string): Received[] {
  return txs.flatMap((t) => {
    if (t.vin.some((i) => i.prevout?.scriptpubkey_address === address)) return [];
    const value = t.vout.reduce((n, o) => (o.scriptpubkey_address === address ? n + BigInt(o.value) : n), 0n);
    if (value === 0n) return [];
    return [{ txid: t.txid, value, confirmed: t.status.confirmed, ...(t.status.block_time ? { at: t.status.block_time * 1000 } : {}) }];
  });
}

/** Pages of an explorer that are read at most. */
const PAGES = 8;

/** Transactions of an address, newest first, as far back as is worth asking. */
export async function historyOf(get: (path: string) => Promise<ExplorerTx[]>, address: string): Promise<ExplorerTx[]> {
  const all = await get(`/address/${address}/txs`);
  let last = all.filter((t) => t.status.confirmed);
  for (let page = 1; last.length >= 10 && page < PAGES; page++) {
    const seen = new Set(all.map((t) => t.txid));
    const next = (await get(`/address/${address}/txs/chain/${last.at(-1)!.txid}`)).filter((t) => !seen.has(t.txid));
    all.push(...next);
    last = next;
  }
  return all;
}
