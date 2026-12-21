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
  /** Commit tx: 1 P2TR key-path input, 2 outputs. */
  commitVbytes: 154,
  /** Reveal tx non-witness part: version, locktime, 1 input, 1 output. */
  revealBaseVbytes: 95,
  /** Witness framing: signature, control block, envelope opcodes, pubkey. ASSUMPTION. */
  witnessOverheadBytes: 120,
  /** Script pushes are capped at 520 bytes; each costs a 3-byte OP_PUSHDATA2 prefix. */
  pushChunkBytes: 520,
  pushPrefixBytes: 3,
  /** Sats left in the inscription output (ord's default). Kept by the user. */
  postage: 10_000n,
} as const;

export function ordinalsVbytes(sizeBytes: number, mimeType: string) {
  const chunks = Math.max(1, Math.ceil(sizeBytes / ORDINALS.pushChunkBytes));
  const witnessBytes =
    sizeBytes +
    chunks * ORDINALS.pushPrefixBytes +
    new TextEncoder().encode(mimeType).length +
    ORDINALS.witnessOverheadBytes;
  // Witness bytes weigh 1 unit each; 4 units make a vbyte.
  const reveal = ORDINALS.revealBaseVbytes + Math.ceil(witnessBytes / 4);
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
    postage: { value: ORDINALS.postage, decimals: info.asset.decimals, symbol: info.asset.symbol },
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
