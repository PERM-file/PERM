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

/** How long a quote is honoured before the user must re-confirm. */
export const QUOTE_LOCK_MS = 10 * 60 * 1000;

export interface Quote extends RouteEstimate {
  info: RouteInfo;
  networkUsd: number;
  postageUsd: number;
  /**
   * What the user pays: the network's own price, nothing added. PERM routes and
   * runs the job; it takes no fee. Postage is shown apart: it stays with the user.
   */
  totalUsd: number;
}

export interface QuoteOptions {
  tier?: Tier;
}

export function amountToNumber(a: Amount): number {
  return Number(a.value) / 10 ** a.decimals;
}

export function amountToUsd(a: Amount, conditions: NetworkConditions): number {
  return amountToNumber(a) * conditions.usd[a.symbol];
}

export function quoteRoute(
  estimate: RouteEstimate,
  conditions: NetworkConditions,
): Quote {
  const networkUsd = amountToUsd(estimate.network, conditions);
  const postageUsd = estimate.postage ? amountToUsd(estimate.postage, conditions) : 0;
  return {
    ...estimate,
    info: ROUTES[estimate.route],
    networkUsd,
    postageUsd,
    totalUsd: networkUsd,
  };
}

/** Quote every route for one file: routes that fit first, cheapest first. */
export function quoteAll(
  file: FileFacts,
  conditions: NetworkConditions,
  opts: QuoteOptions = {},
): Quote[] {
  return ROUTE_IDS.map((id) =>
    quoteRoute(estimateRoute(id, file, conditions, opts.tier), conditions),
  ).sort((a, b) => Number(b.fits) - Number(a.fits) || a.totalUsd - b.totalUsd);
}
