import type { PermanenceGrade, RouteId, RouteInfo, Tier } from '@inscribe/core';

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
  networkUsd: number;
  postageUsd: number;
  serviceFeeUsd: number;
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

export const anchorFingerprint = (sha256: string) => post<AnchorResponse>('/api/anchor', { sha256 });

export type { PermanenceGrade, Tier };
