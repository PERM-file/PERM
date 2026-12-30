import { hex } from '@scure/base';
import { CHAINS, fetchTxHex, inscriptionId, paymentsTo, type Chain, type ExplorerTx } from '@perm/inscribe';
import { envelopes, type Envelope } from './read';

/** Finds the inscriptions an address holds, straight from the chain. No index and no server of PERM is asked. */

/** An output that may carry an inscription. */
export interface Output {
  txid: string;
  vout: number;
  confirmed: boolean;
  at?: number;
}

export interface Kept extends Output {
  id: string;
  contentType: string;
  /** Stored compressed: the bytes are not the file itself. */
  packed: boolean;
  bytes: Uint8Array;
}

/** Inscriptions sit in small outputs. Everything larger is money. */
const MOST_VALUE = 100_000n;
/** Moves an inscription is followed back through. */
const HOPS = 5;

export async function outputsOf(chain: Chain, address: string): Promise<Output[]> {
  const when = (o: Output) => o.at ?? (o.confirmed ? 0 : Number.MAX_SAFE_INTEGER);
  return (await paymentsTo(chain, address))
    .filter((u) => u.value <= MOST_VALUE)
    .map(({ txid, vout, confirmed, at }) => ({ txid, vout, confirmed: confirmed === true, ...(at ? { at } : {}) }))
    .sort((a, b) => when(b) - when(a));
}

/** The input that the first coin of an output came from. */
export function cameFrom(tx: Pick<ExplorerTx, 'vin' | 'vout'>, vout: number): { txid: string; vout: number } | null {
  let before = tx.vout.slice(0, vout).reduce((n, o) => n + o.value, 0);
  for (const i of tx.vin) {
    if (!i.prevout) return null;
    if (before < i.prevout.value) return { txid: i.txid, vout: i.vout };
    before -= i.prevout.value;
  }
  return null;
}

/** The inscription in an output, or null. It may have been moved since it was written. */
async function find(chain: Chain, o: Output): Promise<{ txid: string; found: Envelope } | null> {
  let at: { txid: string; vout: number } = o;
  for (let hop = 0; hop <= HOPS; hop++) {
    const all = envelopes(hex.decode(await fetchTxHex(chain, at.txid)));
    if (all[0]) return at.vout === 0 ? { txid: at.txid, found: all[0] } : null;
    if (hop === HOPS) break;
    const res = await fetch(`${CHAINS[chain].api}/api/tx/${at.txid}`, { signal: AbortSignal.timeout(15_000) });
    if (!res.ok) throw new Error(`the ${CHAINS[chain].name} network does not answer right now.`);
    const before = cameFrom((await res.json()) as ExplorerTx, at.vout);
    if (!before) return null;
    at = before;
  }
  return null;
}

const known = new Map<string, Promise<Kept | null>>();

export function keptIn(chain: Chain, o: Output): Promise<Kept | null> {
  const key = `${o.txid}:${o.vout}`;
  let kept = known.get(key);
  if (!kept) {
    kept = find(chain, o).then(
      (x) => x && { ...o, id: inscriptionId(x.txid), contentType: x.found.contentType ?? '', packed: !!x.found.contentEncoding, bytes: x.found.body },
    );
    kept.catch(() => known.delete(key));
    known.set(key, kept);
  }
  return kept;
}
