export type RouteId =
  | 'bitcoin'
  | 'litecoin'
  | 'dogecoin'
  | 'bsv'
  | 'arweave'
  | 'ethereum'
  | 'anchor';

/** How permanent a route is, per the product spec's storage-routes table. */
export type PermanenceGrade = 'A' | 'A-' | 'B+' | 'B';

/** Speed tier; only chains with a fee market by confirmation time use it. */
export type Tier = 'economy' | 'normal' | 'fast';

export type AssetSymbol = 'BTC' | 'LTC' | 'DOGE' | 'BSV' | 'AR' | 'ETH';

/** An amount in a chain's smallest unit (sats, litoshis, koinu, winc, wei). */
export interface Amount {
  value: bigint;
  decimals: number;
  symbol: AssetSymbol;
}

export interface RouteInfo {
  id: RouteId;
  name: string;
  grade: PermanenceGrade;
  /** False for fingerprint-only routes: the proof is stored, not the file. */
  storesFile: boolean;
  /** Largest file the route takes in one item; null means no practical limit. */
  maxBytes: number | null;
  /** What the route's permanence depends on, in plain words. */
  dependsOn: string;
  /** Roadmap phase in which the route goes live for inscribing. */
  phase: 0 | 1 | 2;
  asset: { symbol: AssetSymbol; decimals: number; baseUnit: string };
}

/** What a quote needs to know about a file. Never the file itself. */
export interface FileFacts {
  sizeBytes: number;
  /** Count of 0x00 bytes; only Ethereum calldata pricing uses it. */
  zeroBytes?: number;
  mimeType: string;
}

/** Live (or fallback) fee and price inputs for every route. */
export interface NetworkConditions {
  /** sat per vbyte, by tier. */
  bitcoin: Record<Tier, number>;
  /** litoshi per vbyte, by tier. */
  litecoin: Record<Tier, number>;
  /** koinu (1e-8 DOGE) per 1000 bytes. */
  dogecoin: { koinuPerKb: number };
  /** sat per 1000 bytes. */
  bsv: { satPerKb: number };
  /** winc (1e-12 AR-equivalent credits) per GiB, from the bundler's price endpoint. */
  arweave: { wincPerGiB: bigint };
  ethereum: { gasPriceWei: bigint };
  /** USD price of one whole coin. */
  usd: Record<AssetSymbol, number>;
}

export interface RouteEstimate {
  route: RouteId;
  fits: boolean;
  /** Why the file does not fit, when fits is false. */
  reason?: string;
  /** Fee paid to the network. */
  network: Amount;
  /** Value that is spent but stays with the user, such as ordinal postage. */
  postage?: Amount;
  /** Human-readable working, for the quote breakdown. */
  detail: string;
  /** Covered by a free tier: nothing to pay on the network, and no PERM fee. */
  free?: true;
}
