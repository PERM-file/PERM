import topicsFile from '../../edition/topics.json';
import { pieceCount } from '../../shared/format';
import { MAX_ORDER_ARTICLES, titleOf } from '../../shared/pages';
import { networkFee, POSTAGE } from '../../shared/price';
import { api, imageUrl, type Kept, type State } from './api';
import { cut, esc, plural, STAR } from './dom';

export interface Known {
  page: string;
  title: string;
  lead: string;
  image: string | null;
  size: number;
  pieces: number;
}

export interface Topic {
  name: string;
  slug: string;
  articles: Known[];
}

export const topics: Topic[] = topicsFile.map((t) => ({ ...t, slug: t.name.replace(/[^a-z]+/g, '-') }));
const known = new Map(topics.flatMap((t) => t.articles.map((a) => [a.page, a] as const)));
export const knownArticle = (page: string) => known.get(page);

export let state: State;
let kept = new Map<string, Kept>();

export async function refresh() {
  state = await api.state();
  kept = new Map(state.permanent.map((k) => [k.page, k]));
}

export const isPermanent = (page: string) => kept.has(page);
export const makers = (page: string) => kept.get(page)?.by ?? [];

/** Everyone who made something permanent, most articles first. */
export function people(): [name: string, articles: Kept[]][] {
  const all = new Map<string, Kept[]>();
  for (const k of state.permanent) for (const name of k.by) all.set(name, [...(all.get(name) ?? []), k]);
  return [...all].sort((a, b) => b[1].length - a[1].length);
}

export const personPath = (name: string) => `/by/${encodeURIComponent(name)}`;
export const personLink = (name: string) => `<a href="${esc(personPath(name))}">${esc(name)}</a>`;
export const makerLinks = (page: string) => makers(page).map(personLink).join(', ');

// --- Money ----------------------------------------------------------------------------

/** What the network takes for articles of these sizes, in litoshis. */
export const feeOf = (sizes: number[]) =>
  sizes.reduce((n, bytes) => n + networkFee(bytes, pieceCount(bytes), state.feeRate), 0);
export const postageOf = (pieces: number) => pieces * POSTAGE;

export const ltc = (litoshis: number | bigint) => `${(Number(litoshis) / 1e8).toFixed(8).replace(/0{1,5}$/, '')} LTC`;
export function money(litoshis: number | bigint): string {
  if (!state.usd) return ltc(litoshis);
  const usd = (Number(litoshis) / 1e8) * state.usd;
  return usd < 0.01 ? 'less than $0.01' : `$${usd.toFixed(2)}`;
}
export const about = (litoshis: number | bigint) => money(litoshis).replace(/^\$/, 'about $');

// --- What the visitor has chosen, on any page --------------------------------------------

export const chosen = new Map<string, { title: string; size: number | null }>();

export function choose(page: string, on = !chosen.has(page)) {
  if (on && !isPermanent(page)) {
    const k = known.get(page);
    chosen.set(page, { title: k?.title ?? titleOf(page), size: k?.size ?? null });
  } else chosen.delete(page);
}

/** As many as fit into one order. */
export function chooseAll(pages: string[]) {
  for (const page of pages) if (chosen.size < MAX_ORDER_ARTICLES) choose(page, true);
}

export function dropPermanent() {
  for (const page of chosen.keys()) if (isPermanent(page)) chosen.delete(page);
}

/** Price of everything chosen; articles not measured yet are left out and counted. */
export function chosenPrice() {
  const sizes = [...chosen.values()].map((c) => c.size);
  const measured = sizes.filter((s) => s !== null);
  return { fee: feeOf(measured), open: sizes.length - measured.length };
}

let measuring: Promise<void> | null = null;

/** Measure what is not measured yet. Asked again while it runs, it goes on with what was added. */
export const measure = (): Promise<void> => (measuring ??= measureOpen().finally(() => (measuring = null)));

async function measureOpen() {
  for (;;) {
    const open = [...chosen].filter(([, c]) => c.size === null).map(([page]) => page).slice(0, 5);
    if (!open.length) return;
    const answers = new Map((await api.quote(open)).map((q) => [q.page, q]));
    for (const page of open) {
      const q = answers.get(page);
      const c = chosen.get(page);
      if (!q || q.missing || q.permanent) chosen.delete(page);
      else if (c) c.size = q.size;
    }
  }
}

export function choiceBar(hint: string): string {
  const list = [...chosen.values()];
  if (!list.length) return `<p class="dim">${hint}</p>`;
  const { fee, open } = chosenPrice();
  const price = open === 0 ? `, ${about(fee)}` : '';
  const names = list.slice(0, 4).map((c) => esc(c.title)).join(', ');
  return `<div><p><strong>${plural(list.length, 'article')} chosen${price}</strong></p><p class="dim small">${names}${list.length > 4 ? ` and ${list.length - 4} more` : ''}</p></div><span class="acts"><button class="btn" data-do="clear">clear</button><a class="btn btn--solid go" href="/perm/name">${STAR}PERM ${list.length === 1 ? 'it' : 'them'}</a></span>`;
}

// --- Cards -----------------------------------------------------------------------------------

export const picture = (path: string | null, cls = '') =>
  path ? `<img class="${cls}" alt="" loading="lazy" src="${esc(imageUrl(path))}">` : '<span class="nopic" aria-hidden="true"></span>';

export const cardFace = (a: { title: string; lead: string; image: string | null }) =>
  `${picture(a.image)}<strong>${esc(a.title)}</strong><span class="dim small">${cut(a.lead, 95)}</span>`;
