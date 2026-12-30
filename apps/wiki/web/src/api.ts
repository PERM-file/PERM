import type { ArticleImage, Heading } from '../../shared/format';

export interface Kept {
  page: string;
  by: string[];
  pieces: number;
  at: string;
}

export interface State {
  edition: string;
  articles: number;
  bytes: number;
  payments: boolean;
  /** PERM's address for sponsors who don't want to keep anything; null where it is not offered. */
  sponsor: string | null;
  /** Whether a pocket can be filled with SOL. */
  swap?: boolean;
  /** Whether the site is meant to be found, so that its address may be shown on cards. */
  listed: boolean;
  feeRate: number;
  usd: number | null;
  permanent: Kept[];
}

export interface Claim {
  page: string;
  piece: number;
  txid: string;
  by: string;
  confirmed: boolean;
}

/** What one wallet made permanent. */
export interface WalletArticle extends Kept {
  bytes: number;
  txid: string;
}

export interface WalletFacts {
  articles: WalletArticle[];
  /** Place among all wallets by number of articles; 0 without any. */
  place: number;
  wallets: number;
}

export type News =
  | { kind: 'articles'; at: string; by: string; pages: string[]; pieces: number; bytes: number; txid: string; total: number; person?: number }
  | { kind: 'milestone'; at: string; by: string; page: string; txid: string; total: number }
  | { kind: 'topic'; at: string; by: string; page: string; txid: string; topic: string; articles: number };

export interface Hit {
  page: string;
  title: string;
  via?: string;
}

export interface Facts {
  page: string;
  title: string;
  lead: string;
  image: string | null;
}

export interface Status {
  page: string;
  title: string;
  permanent: boolean;
  manifest: { size: number; pieces: string[] } | null;
  claims: Claim[];
}

/** An article that is not permanent yet comes with its text; its images are loaded one by one. */
export interface Reading extends Status {
  revision: number;
  source: string;
  lead: string;
  contents: Heading[];
  html: string;
  images: ArticleImage[];
  paths: string[];
}

export interface Quote {
  page: string;
  missing?: boolean;
  size: number;
  pieces: number;
  permanent: boolean;
  held: boolean;
}

export interface Hold {
  token: string;
  until: number;
  articles: { page: string; size: number; pieces: string[] }[];
}

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    /** Articles that others made permanent, or are paying for right now. */
    readonly taken: { permanent: string[]; held: string[] } = { permanent: [], held: [] },
  ) {
    super(message);
  }
}

async function ask(path: string, init?: RequestInit): Promise<Response> {
  let res: Response;
  try {
    res = await fetch(path, init);
  } catch {
    throw new ApiError('no connection. please check your internet and try again.', 0);
  }
  if (res.ok) return res;
  const { error, permanent = [], held = [] } = (await res.json().catch(() => ({}))) as { error?: string; permanent?: string[]; held?: string[] };
  throw new ApiError(error ?? `the server answered ${res.status}. please try again.`, res.status, { permanent, held });
}

const json = async <T>(path: string, init?: RequestInit) => (await (await ask(path, init)).json()) as T;
const post = <T>(path: string, body: unknown) =>
  json<T>(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

export const encodePage = (page: string) => page.split('/').map(encodeURIComponent).join('/');
export const imageUrl = (path: string) => `/image/${encodePage(path)}`;

const seen = new Map<string, Promise<Facts>>();

export const api = {
  state: () => json<State>('/api/state'),
  search: (q: string, signal?: AbortSignal) => json<Hit[]>(`/api/search?q=${encodeURIComponent(q)}`, { signal }),
  random: () => json<{ page: string | null }>('/api/random'),
  page: (page: string) => json<Status | Reading>(`/api/page/${encodePage(page)}`),
  facts(page: string) {
    let known = seen.get(page);
    if (!known) {
      known = json<Facts>(`/api/facts/${encodePage(page)}`);
      known.catch(() => seen.delete(page));
      seen.set(page, known);
    }
    return known;
  },
  file: async (page: string) => new Uint8Array(await (await ask(`/api/file/${encodePage(page)}`)).arrayBuffer()),
  // Not in the address line, where servers on the way could log it.
  wallet: (address: string) => post<WalletFacts>('/api/wallet', { address }),
  latest: () => json<News[]>('/api/latest'),
  map: () => json<{ from: string; permanent: number }[]>('/api/map'),
  mapArea: (square: number) => json<{ from: string; permanent: number }[]>(`/api/map/${square}`),
  mapArticles: (square: number, part: number) =>
    json<{ page: string; title: string; by: string[] | null }[]>(`/api/map/${square}/${part}`),
  quote: (pages: string[]) => post<Quote[]>('/api/quote', { pages }),
  hold: (pages: string[], token?: string) => post<Hold>('/api/hold', { pages, token }),
  release: (token: string) => post('/api/release', { token }),
  claim: (txid: string) => post<Claim>('/api/claims', { txid }),
  conditions: () => json<{ feeRate: number; usd: number | null }>('/api/ltc/conditions'),
  payments: (address: string) => json<{ txid: string; vout: number; value: number; confirmed: boolean }[]>(`/api/ltc/payments/${address}`),
  received: (address: string) => json<{ txid: string; value: number; confirmed: boolean; at?: number }[]>(`/api/ltc/received/${address}`),
  txHex: async (txid: string) => (await ask(`/api/ltc/tx/${txid}`)).text(),
  confirmed: async (txid: string) => (await json<{ confirmed: boolean | null }>(`/api/ltc/status/${txid}`)).confirmed,
  broadcast: (txHex: string) => json<{ txid: string }>('/api/ltc/tx', { method: 'POST', body: txHex }),
};
