import { ROUTE_IDS, ROUTES } from './routes/catalog.js';
import { estimateRoute } from './routes/estimators.js';
import type {
  Amount,
  FileFacts,
  NetworkConditions,
  RouteEstimate,
  RouteInfo,
  Tier,
} from './routes/types.js';

/** Proposed pricing from the spec's business-model table. */
export const SERVICE_FEE = {
  minimumUsd: 1,
  shareOfNetworkCost: 0.1,
  /** Discount when the service fee is paid in the PERM token. */
  tokenDiscount: 0.25,
} as const;

/** How long a quote is honoured before the user must re-confirm. */
export const QUOTE_LOCK_MS = 10 * 60 * 1000;

export interface Quote extends RouteEstimate {
  info: RouteInfo;
  networkUsd: number;
  postageUsd: number;
  serviceFeeUsd: number;
  /** Network fee + service fee. Postage is shown apart: it stays with the user. */
  totalUsd: number;
}

export interface QuoteOptions {
  tier?: Tier;
  payInToken?: boolean;
}

export function amountToNumber(a: Amount): number {
  return Number(a.value) / 10 ** a.decimals;
}

export function amountToUsd(a: Amount, conditions: NetworkConditions): number {
  return amountToNumber(a) * conditions.usd[a.symbol];
}

export function serviceFeeUsd(
  estimate: RouteEstimate,
  networkUsd: number,
  payInToken = false,
): number {
  if (!ROUTES[estimate.route].storesFile || estimate.free) return 0;
  const base = Math.max(SERVICE_FEE.minimumUsd, networkUsd * SERVICE_FEE.shareOfNetworkCost);
  return payInToken ? base * (1 - SERVICE_FEE.tokenDiscount) : base;
}

export function quoteRoute(
  estimate: RouteEstimate,
  conditions: NetworkConditions,
  opts: QuoteOptions = {},
): Quote {
  const networkUsd = amountToUsd(estimate.network, conditions);
  const postageUsd = estimate.postage ? amountToUsd(estimate.postage, conditions) : 0;
  const fee = serviceFeeUsd(estimate, networkUsd, opts.payInToken);
  return {
    ...estimate,
    info: ROUTES[estimate.route],
    networkUsd,
    postageUsd,
    serviceFeeUsd: fee,
    totalUsd: networkUsd + fee,
  };
}

/** Quote every route for one file: routes that fit first, cheapest first. */
export function quoteAll(
  file: FileFacts,
  conditions: NetworkConditions,
  opts: QuoteOptions = {},
): Quote[] {
  return ROUTE_IDS.map((id) =>
    quoteRoute(estimateRoute(id, file, conditions, opts.tier), conditions, opts),
  ).sort((a, b) => Number(b.fits) - Number(a.fits) || a.totalUsd - b.totalUsd);
}
