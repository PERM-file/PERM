import { ANONYMOUS } from '../shared/names';

/** The last things that happened, told so that each one can be announced. */

export interface Done {
  page: string;
  by: string;
  /** Wallet it went to, or the payment itself for sponsors. Only used to put one payment together. */
  to?: string;
  pieces: number;
  bytes: number;
  at: string;
  txid: string;
}

export type News =
  | {
      kind: 'articles';
      at: string;
      by: string;
      pages: string[];
      pieces: number;
      bytes: number;
      txid: string;
      /** Articles permanent after this. */
      total: number;
      /** Set the first time a name appears: how many names there are now. */
      person?: number;
    }
  | { kind: 'milestone'; at: string; by: string; page: string; txid: string; total: number }
  | { kind: 'topic'; at: string; by: string; page: string; txid: string; topic: string; articles: number };

const TOGETHER_MS = 30 * 60_000;

/** 1, 10, 25, 50, 100, 250, 500, 1,000 and so on. */
export const isMilestone = (n: number) => n === 1 || (n >= 10 && /^(1|25|5)0*$/.test(String(n)) && n !== 5);

export function latest(done: Done[], topics: { name: string; pages: string[] }[], limit = 60): News[] {
  const news: News[] = [];
  const names = new Set<string>();
  const missing = new Map(topics.map((t) => [t, new Set(t.pages)]));
  let group: (News & { kind: 'articles' }) | null = null;
  let wallet: string | undefined;
  [...done]
    .sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0))
    .forEach((d, i) => {
      const { page, by, at, txid } = d;
      const total = i + 1;
      if (group && d.to && wallet === d.to && group.by === by && Date.parse(at) - Date.parse(group.at) < TOGETHER_MS) {
        group.pages.push(page);
        group.pieces += d.pieces;
        group.bytes += d.bytes;
        group.at = at;
        group.total = total;
      } else {
        group = { kind: 'articles', at, by, pages: [page], pieces: d.pieces, bytes: d.bytes, txid, total };
        wallet = d.to;
        news.push(group);
        if (by !== ANONYMOUS && !names.has(by)) {
          names.add(by);
          group.person = names.size;
        }
      }
      if (isMilestone(total)) news.push({ kind: 'milestone', at, by, page, txid, total });
      for (const [topic, open] of missing) {
        if (open.delete(page) && open.size === 0) news.push({ kind: 'topic', at, by, page, txid, topic: topic.name, articles: topic.pages.length });
      }
    });
  return news.reverse().slice(0, limit);
}
