import type { PermanenceGrade, RouteId, RouteInfo, Tier } from '@perm/core';

export interface JsonAmount {
  value: string;
  decimals: number;
  symbol: string;
}

export interface JsonQuote {
  route: RouteId;
  info: RouteInfo;
  fits: boolean;
  reason?: string;
  network: JsonAmount;
  postage?: JsonAmount;
  detail: string;
  /** Set when the network stores this file at no cost. */
  free?: true;
  networkUsd: number;
  postageUsd: number;
  totalUsd: number;
}

export interface QuoteResponse {
  tier: Tier;
  quotes: JsonQuote[];
  sources: Record<string, 'live' | 'fallback'>;
  fetchedAt: string;
  lockedUntil: string;
}

export interface AnchorResponse {
  sha256: string;
  calendar: string;
  status: 'pending';
  ots: string;
  submittedAt: string;
}

async function post<T>(path: string, body: unknown): Promise<T> {
  const res = await fetch(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(json.error ?? `Request failed (${res.status})`);
  return json as T;
}

export const getQuotes = (body: { sizeBytes: number; zeroBytes?: number; mimeType: string; tier: Tier }) =>
  post<QuoteResponse>('/api/quote', body);

export interface AppConfig {
  /** Whether this server offers free Arweave storage for small files. */
  arweaveStorage: boolean;
  arweaveFreeBytes: number;
  /** Whether this server offers Bitcoin and Litecoin inscriptions. */
  inscriptions: boolean;
  /** Whether visitors can fill a pocket and pay Litecoin inscriptions from it. */
  pocket: boolean;
  /** Whether the pocket can be filled with SOL. */
  swap?: boolean;
}

export async function getConfig(): Promise<AppConfig> {
  try {
    const res = await fetch('/api/config');
    if (res.ok) return (await res.json()) as AppConfig;
  } catch {
    // Fall through: offer what works without the server's say-so.
  }
  return { arweaveStorage: false, arweaveFreeBytes: 0, inscriptions: false, pocket: false };
}

export const anchorFingerprint = (sha256: string) => post<AnchorResponse>('/api/anchor', { sha256 });

export type { PermanenceGrade, Tier };

/**
 * Has a pending proof reached Bitcoin? PERM's server asks the calendar, which
 * the browser cannot reach itself. Null while it is still pending.
 */
export async function upgradeTimestamp(calendar: string, commitment: string): Promise<Uint8Array | null> {
  const r = await post<{ status: 'complete'; timestamp: string } | { status: 'pending' }>('/api/upgrade', { calendar, commitment });
  if (r.status !== 'complete') return null;
  const bin = atob(r.timestamp);
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}
