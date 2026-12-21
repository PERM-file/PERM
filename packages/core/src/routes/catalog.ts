import type { RouteId, RouteInfo } from './types.js';

/**
 * Every route Inscribe offers. Grades and dependencies follow the product
 * spec's storage-routes table; size limits are conservative and enforced
 * before a quote is shown as available.
 */
export const ROUTES: Record<RouteId, RouteInfo> = {
  anchor: {
    id: 'anchor',
    name: 'Fingerprint anchor (OpenTimestamps)',
    grade: 'A',
    storesFile: false,
    maxBytes: null,
    dependsOn: 'Bitcoin, for the proof. The user keeps their own copy of the file.',
    phase: 0,
    asset: { symbol: 'BTC', decimals: 8, baseUnit: 'sat' },
  },
  bitcoin: {
    id: 'bitcoin',
    name: 'Bitcoin Ordinals',
    grade: 'A',
    storesFile: true,
    maxBytes: 390_000,
    dependsOn: 'Archival full nodes; pruned nodes drop witness data.',
    phase: 1,
    asset: { symbol: 'BTC', decimals: 8, baseUnit: 'sat' },
  },
  arweave: {
    id: 'arweave',
    name: 'Arweave',
    grade: 'A-',
    storesFile: true,
    maxBytes: null,
    dependsOn: 'Storage endowment economics and miner incentives.',
    phase: 1,
    asset: { symbol: 'AR', decimals: 12, baseUnit: 'winc' },
  },
  litecoin: {
    id: 'litecoin',
    name: 'Litecoin Ordinals',
    grade: 'A-',
    storesFile: true,
    maxBytes: 390_000,
    dependsOn: 'A smaller node set than Bitcoin.',
    phase: 1,
    asset: { symbol: 'LTC', decimals: 8, baseUnit: 'litoshi' },
  },
  dogecoin: {
    id: 'dogecoin',
    name: 'Dogecoin Doginals',
    grade: 'B+',
    storesFile: true,
    maxBytes: 400_000,
    dependsOn: 'Doginals indexers to reassemble and display chained data.',
    phase: 2,
    asset: { symbol: 'DOGE', decimals: 8, baseUnit: 'koinu' },
  },
  bsv: {
    id: 'bsv',
    name: 'BSV 1Sat Ordinals',
    grade: 'B',
    storesFile: true,
    maxBytes: 10_000_000,
    dependsOn: 'A small set of large nodes.',
    phase: 2,
    asset: { symbol: 'BSV', decimals: 8, baseUnit: 'sat' },
  },
  ethereum: {
    id: 'ethereum',
    name: 'Ethereum L1 calldata',
    grade: 'B',
    storesFile: true,
    maxBytes: 125_000,
    dependsOn: 'Clients prune old history (EIP-4444); long-term reads rely on archives.',
    phase: 2,
    asset: { symbol: 'ETH', decimals: 18, baseUnit: 'wei' },
  },
};

export const ROUTE_IDS = Object.keys(ROUTES) as RouteId[];
