import { ROUTES } from './catalog.js';
import type {
  FileFacts,
  NetworkConditions,
  RouteEstimate,
  RouteId,
  RouteInfo,
  Tier,
} from './types.js';

/**
 * Cost formulas, one per route. Each returns the network fee in the chain's
 * smallest unit. Constants marked ASSUMPTION are estimates to verify against
 * real transactions on testnet before launch (roadmap gate 1: quotes within
 * 5% of actual fees).
 */

const ceilDiv = (a: bigint, b: bigint) => (a + b - 1n) / b;

function sizeCheck(info: RouteInfo, file: FileFacts): Pick<RouteEstimate, 'fits' | 'reason'> {
  if (info.maxBytes !== null && file.sizeBytes > info.maxBytes) {
    return {
      fits: false,
      reason: `File is ${file.sizeBytes.toLocaleString('en-US')} bytes; ${info.name} takes up to ${info.maxBytes.toLocaleString('en-US')} per item.`,
    };
  }
  return { fits: true };
}

// --- Bitcoin and Litecoin Ordinals -----------------------------------------

export const ORDINALS = {
  /**
   * Commit tx, paid by the visitor's own wallet: about one input and two
   * outputs. The wallet sets this fee itself; PERM shows it as an estimate.
   */
  commitVbytes: 154,
  /**
   * Reveal tx without witness: version, counts, one input, one taproot
   * output, locktime (94 bytes), at 4 weight units each.
   */
  revealBaseWeight: 376,
  /** Witness framing: marker and flag (2), item count (1), signature (65), control block (34). */
  revealWitnessFramingBytes: 102,
  /** Script pushes are capped at 520 bytes. */
  pushChunkBytes: 520,
  /** Value of the inscription output, which the visitor keeps. */
  postage: { bitcoin: 546n, litecoin: 10_000n },
} as const;

const pushBytes = (n: number) => (n === 0 ? 0 : n + (n <= 75 ? 1 : n <= 255 ? 2 : 3));
const compactSizeBytes = (n: number) => (n < 0xfd ? 1 : n <= 0xffff ? 3 : 5);

/** Exact reveal size for a taproot destination; matches Bitcoin Core and Litecoin Core on regtest. */
export function ordinalsVbytes(sizeBytes: number, mimeType: string) {
  const full = Math.floor(sizeBytes / ORDINALS.pushChunkBytes);
  const body = full * pushBytes(ORDINALS.pushChunkBytes) + pushBytes(sizeBytes % ORDINALS.pushChunkBytes);
  const typeBytes = new TextEncoder().encode(mimeType).length;
  // Script: key push and OP_CHECKSIG (34), OP_FALSE OP_IF (2), "ord" (4), tag (2),
  // content-type push, OP_0 (1), body, OP_ENDIF (1).
  const scriptBytes = 44 + pushBytes(typeBytes) + body;
  const witness = ORDINALS.revealWitnessFramingBytes + compactSizeBytes(scriptBytes) + scriptBytes;
  const reveal = Math.ceil((ORDINALS.revealBaseWeight + witness) / 4);
  return { commit: ORDINALS.commitVbytes, reveal, total: ORDINALS.commitVbytes + reveal };
}

function ordinalsEstimate(
  id: 'bitcoin' | 'litecoin',
  file: FileFacts,
  feeRate: number,
): RouteEstimate {
  const info = ROUTES[id];
  const vb = ordinalsVbytes(file.sizeBytes, file.mimeType);
  const fee = BigInt(Math.ceil(vb.total * feeRate));
  const unit = info.asset.baseUnit;
  return {
    route: id,
    ...sizeCheck(info, file),
    network: { value: fee, decimals: info.asset.decimals, symbol: info.asset.symbol },
    postage: { value: ORDINALS.postage[id], decimals: info.asset.decimals, symbol: info.asset.symbol },
    detail: `${vb.total.toLocaleString('en-US')} vB (commit ${vb.commit} + reveal ${vb.reveal.toLocaleString('en-US')}) × ${feeRate} ${unit}/vB`,
  };
}

// --- Dogecoin Doginals ------------------------------------------------------

export const DOGINALS = {
  /** Data carried per chained transaction. ASSUMPTION: verify against the doginals tool. */
  dataBytesPerTx: 50_000,
  /** Inputs, outputs and signatures per chained tx. ASSUMPTION. */
  perTxOverheadBytes: 250,
  /** Push prefix per 520-byte chunk inside P2SH scriptSigs. ASSUMPTION. */
  perChunkOverheadBytes: 4,
} as const;

function dogecoinEstimate(file: FileFacts, c: NetworkConditions): RouteEstimate {
  const info = ROUTES.dogecoin;
  const txs = Math.max(1, Math.ceil(file.sizeBytes / DOGINALS.dataBytesPerTx));
  const chunks = Math.max(1, Math.ceil(file.sizeBytes / 520));
  const txBytes =
    file.sizeBytes + chunks * DOGINALS.perChunkOverheadBytes + txs * DOGINALS.perTxOverheadBytes;
  const fee = BigInt(Math.ceil((txBytes / 1000) * c.dogecoin.koinuPerKb));
  return {
    route: 'dogecoin',
    ...sizeCheck(info, file),
    network: { value: fee, decimals: 8, symbol: 'DOGE' },
    detail: `${txBytes.toLocaleString('en-US')} bytes over ${txs} chained tx × ${c.dogecoin.koinuPerKb.toLocaleString('en-US')} koinu/kB`,
  };
}

// --- BSV 1Sat Ordinals ------------------------------------------------------

export const ONESAT = {
  /** Inputs, change output and script framing. ASSUMPTION. */
  overheadBytes: 300,
  postage: 1n,
} as const;

function bsvEstimate(file: FileFacts, c: NetworkConditions): RouteEstimate {
  const info = ROUTES.bsv;
  const txBytes = file.sizeBytes + ONESAT.overheadBytes;
  const fee = BigInt(Math.max(1, Math.ceil((txBytes / 1000) * c.bsv.satPerKb)));
  return {
    route: 'bsv',
    ...sizeCheck(info, file),
    network: { value: fee, decimals: 8, symbol: 'BSV' },
    postage: { value: ONESAT.postage, decimals: 8, symbol: 'BSV' },
    detail: `${txBytes.toLocaleString('en-US')} bytes × ${c.bsv.satPerKb} sat/kB`,
  };
}

// --- Arweave ----------------------------------------------------------------

const GIB = 1n << 30n;

/**
 * The Turbo bundler stores data items up to this size for free (its
 * /v1/info reports freeUploadLimitBytes), within 10 MiB per signer and per IP.
 */
export const ARWEAVE_FREE_BYTES = 107_520;

/**
 * Bytes a signed data item adds around the file: Ethereum signature and owner
 * (130), presence bytes and tag counts (20), and PERM's four tags (under 200).
 * The free limit applies to the whole item, so the file must leave room for it.
 */
export const ARWEAVE_ITEM_OVERHEAD = 512;

/** Largest file that still fits Turbo's free tier once signed. */
export const ARWEAVE_FREE_FILE_BYTES = ARWEAVE_FREE_BYTES - ARWEAVE_ITEM_OVERHEAD;

function arweaveEstimate(file: FileFacts, c: NetworkConditions): RouteEstimate {
  const info = ROUTES.arweave;
  if (file.sizeBytes <= ARWEAVE_FREE_FILE_BYTES) {
    return {
      route: 'arweave',
      ...sizeCheck(info, file),
      network: { value: 0n, decimals: 12, symbol: 'AR' },
      detail: 'free: files up to 105 KB are covered by the Turbo bundler\'s free tier',
      free: true,
    };
  }
  const winc = ceilDiv(BigInt(file.sizeBytes) * c.arweave.wincPerGiB, GIB);
  return {
    route: 'arweave',
    ...sizeCheck(info, file),
    network: { value: winc, decimals: 12, symbol: 'AR' },
    detail: `${file.sizeBytes.toLocaleString('en-US')} bytes at the bundler's per-GiB price, paid once`,
  };
}

// --- Ethereum L1 calldata ---------------------------------------------------

export const ETH_CALLDATA = {
  baseGas: 21_000,
  /** Standard calldata pricing (EIP-2028). */
  zeroByteGas: 4,
  nonZeroByteGas: 16,
  /** EIP-7623 floor for data-heavy transactions: 10 gas per token, non-zero byte = 4 tokens. */
  floorGasPerToken: 10,
} as const;

export function ethereumCalldataGas(sizeBytes: number, zeroBytes = 0): number {
  const zeros = Math.min(zeroBytes, sizeBytes);
  const nonZeros = sizeBytes - zeros;
  const standard = zeros * ETH_CALLDATA.zeroByteGas + nonZeros * ETH_CALLDATA.nonZeroByteGas;
  const floor = (zeros + 4 * nonZeros) * ETH_CALLDATA.floorGasPerToken;
  return ETH_CALLDATA.baseGas + Math.max(standard, floor);
}

function ethereumEstimate(file: FileFacts, c: NetworkConditions): RouteEstimate {
  const info = ROUTES.ethereum;
  // Without a zero-byte count, assume none: the most expensive case.
  const gas = ethereumCalldataGas(file.sizeBytes, file.zeroBytes ?? 0);
  const gwei = Number(c.ethereum.gasPriceWei) / 1e9;
  return {
    route: 'ethereum',
    ...sizeCheck(info, file),
    network: { value: BigInt(gas) * c.ethereum.gasPriceWei, decimals: 18, symbol: 'ETH' },
    detail: `${gas.toLocaleString('en-US')} gas × ${gwei.toFixed(2)} gwei`,
  };
}

// --- Fingerprint anchor -----------------------------------------------------

function anchorEstimate(file: FileFacts): RouteEstimate {
  return {
    route: 'anchor',
    ...sizeCheck(ROUTES.anchor, file),
    network: { value: 0n, decimals: 8, symbol: 'BTC' },
    detail:
      'OpenTimestamps calendars batch many fingerprints into one Bitcoin transaction. Free; the proof completes after a few hours.',
  };
}

export function estimateRoute(
  id: RouteId,
  file: FileFacts,
  conditions: NetworkConditions,
  tier: Tier = 'normal',
): RouteEstimate {
  switch (id) {
    case 'bitcoin':
      return ordinalsEstimate('bitcoin', file, conditions.bitcoin[tier]);
    case 'litecoin':
      return ordinalsEstimate('litecoin', file, conditions.litecoin[tier]);
    case 'dogecoin':
      return dogecoinEstimate(file, conditions);
    case 'bsv':
      return bsvEstimate(file, conditions);
    case 'arweave':
      return arweaveEstimate(file, conditions);
    case 'ethereum':
      return ethereumEstimate(file, conditions);
    case 'anchor':
      return anchorEstimate(file);
  }
}
