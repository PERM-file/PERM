import { NOT_ARTICLES, titleOf } from '../shared/pages';
import { buildPage, NotAnArticle, pieces, readText, sha256, storedFile, type Page } from './article';
import type { Ledger, Manifest } from './ledger';
import { Lru } from './lru';
import { GUIDE_STEP, type Entry, type Zim } from './zim';

/** Everything the site asks about articles: find, read, measure, and show on the map. */

export interface Hit {
  page: string;
  title: string;
  /** The other name that was found, when it leads to this article. */
  via?: string;
}

export interface Facts {
  page: string;
  title: string;
  lead: string;
  /** Path of the picture in the package. */
  image: string | null;
}

const SQUARES = 600;

/** Measuring an article loads all of its images: only a few at a time, and no endless queue. */
const BUILDS = 4;
const MAX_WAITING = 200;

export class Busy extends Error {}

export class Wiki {
  private readonly reading = new Lru<Page | null>(96 << 20, (p) => (p?.text.html.length ?? 0) * 2 + 1_000);
  private readonly files = new Lru<Buffer>(128 << 20, (f) => f.length);
  private building = 0;
  private readonly waiting: (() => void)[] = [];
  /** Steps of the guide that hold articles. */
  private readonly steps: number[];

  constructor(
    private readonly zim: Zim,
    private readonly ledger: Ledger,
    private readonly edition: string,
    private readonly isLocal: (name: string) => boolean,
    /** Well-known articles, listed first in search results. */
    private readonly known: ReadonlySet<string> = new Set(),
  ) {
    this.steps = zim.guide.flatMap((path, i) => (path[0] === 'C' && !NOT_ARTICLES.test(path.slice(1)) ? [i] : []));
  }

  private async article(entry: Entry | null): Promise<Entry | null> {
    const to = entry && (await this.zim.resolve(entry));
    return to?.mime.startsWith('text/html') && !NOT_ARTICLES.test(to.path) ? to : null;
  }

  /** The article a name leads to, through redirects. */
  async locate(name: string): Promise<Entry | null> {
    const path = name.trim().replaceAll(' ', '_');
    if (!path || NOT_ARTICLES.test(path)) return null;
    const capital = path.charAt(0).toUpperCase() + path.slice(1);
    return (
      (await this.article(await this.zim.find(path))) ??
      (capital === path ? null : await this.article(await this.zim.find(capital)))
    );
  }

  private build = async (entry: Entry, complete: boolean) =>
    buildPage(this.zim, entry.path, entry.title, (await this.zim.read(entry)).toString('utf8'), this.edition, this.isLocal, complete);

  async read(name: string): Promise<Page | null> {
    const entry = await this.locate(name);
    if (!entry) return null;
    return this.reading.get(entry.path, () =>
      this.build(entry, false).catch((err) => {
        if (err instanceof NotAnArticle) return null;
        throw err;
      }),
    );
  }

  /** The article as it is, or would be, on chain. */
  async file(page: string): Promise<Buffer | null> {
    const frozen = this.ledger.frozen(page);
    if (frozen) return frozen;
    const entry = await this.locate(page);
    if (!entry || entry.path !== page) return null;
    return this.files.get(page, () => this.inTurn(async () => storedFile(this.zim, await this.build(entry, true))));
  }

  private async inTurn<T>(work: () => Promise<T>): Promise<T> {
    if (this.building >= BUILDS) {
      if (this.waiting.length >= MAX_WAITING) throw new Busy('many people are choosing articles right now. please try again in a minute.');
      await new Promise<void>((go) => this.waiting.push(go));
    } else this.building++;
    try {
      return await work();
    } finally {
      const next = this.waiting.shift();
      if (next) next();
      else this.building--;
    }
  }

  async manifest(page: string): Promise<Manifest | null> {
    const known = this.ledger.manifest(page);
    if (known) return known;
    const file = await this.file(page);
    return file && { size: file.length, pieces: pieces(file).map(sha256) };
  }

  async facts(name: string): Promise<Facts | null> {
    const page = await this.read(name);
    if (!page) return null;
    const { text, thumb, imagePaths } = page;
    return { page: text.page, title: text.title, lead: text.lead, image: thumb === null ? null : imagePaths[thumb]! };
  }

  /** Text of a stored article, for when the package is gone. */
  frozenText(page: string) {
    const file = this.ledger.frozen(page);
    return file && readText(file);
  }

  image = async (path: string): Promise<{ body: Buffer; mime: string } | null> => {
    const found = await this.zim.find(path);
    const entry = found && (await this.zim.resolve(found));
    if (!entry?.mime.startsWith('image/')) return null;
    return { body: await this.zim.read(entry), mime: entry.mime };
  };

  async search(query: string, limit = 10): Promise<Hit[]> {
    const q = query.trim().replace(/[\s_]+/g, '_').slice(0, 120);
    if (!q) return [];
    const upper = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
    const small = /^(a|an|and|at|by|for|from|in|of|on|or|the|to|with)$/;
    const lower = q.toLowerCase();
    const names = lower
      .split('_')
      .map((w, i) => (i > 0 && small.test(w) ? w : upper(w)))
      .join('_');
    const variants = [...new Set([upper(q), names, upper(lower), ...(q.length <= 6 ? [q.toUpperCase()] : [])])];
    const lists = await Promise.all(variants.map((v) => this.zim.from(v, 60).then((l) => l.filter((e) => e.path.startsWith(v)))));

    const best = new Map<string, { hit: Hit; score: number }>();
    await Promise.all(
      lists.flat().map(async (e) => {
        if (NOT_ARTICLES.test(e.path)) return;
        const to = await this.article(e);
        if (!to) return;
        const exact = e.path.toLowerCase() === lower;
        const direct = to.path.toLowerCase().startsWith(lower);
        let score = Math.min(e.path.length, 90) + (direct ? 0 : 40);
        if (/\(disambiguation\)/.test(to.path)) score += 60;
        if (exact) score -= 200;
        if (this.known.has(to.path)) score -= 100;
        const old = best.get(to.path);
        if (old && old.score <= score) return;
        const hit: Hit = { page: to.path, title: titleOf(to.path) };
        if (!direct) hit.via = titleOf(e.path);
        best.set(to.path, { hit, score });
      }),
    );
    return [...best.values()]
      .sort((a, b) => a.score - b.score || (a.hit.page < b.hit.page ? -1 : 1))
      .slice(0, limit)
      .map((x) => x.hit);
  }

  async random(): Promise<string | null> {
    for (let i = 0; i < 6; i++) {
      const step = this.steps[Math.floor(Math.random() * this.steps.length)];
      const all = step === undefined ? await this.zim.range(0, GUIDE_STEP) : await this.zim.range(step * GUIDE_STEP, GUIDE_STEP);
      const good = all.filter((e) => this.isArticle(e) && !/disambiguation|^List_of|^\d/.test(e.path));
      const pick = good[Math.floor(Math.random() * good.length)];
      if (pick) return pick.path;
    }
    return null;
  }

  private isArticle = (e: Entry) =>
    e.namespace === 'C' && e.target === undefined && e.mime.startsWith('text/html') && !NOT_ARTICLES.test(e.path);

  // --- The map: all articles from A to Z, in three levels ---------------------------

  private get perSquare() {
    return Math.max(1, Math.ceil(this.steps.length / SQUARES));
  }

  /** Position in `steps` of the step that holds a page. */
  private stepOf(page: string): number {
    const want = Buffer.from(`C${page}`);
    let low = 0;
    let high = this.steps.length;
    while (low < high) {
      const mid = (low + high) >> 1;
      if (Buffer.compare(Buffer.from(this.zim.guide[this.steps[mid]!]!), want) <= 0) low = mid + 1;
      else high = mid;
    }
    return Math.max(0, low - 1);
  }

  private squares(at: number[], group: (page: string) => number) {
    const kept = new Map<number, number>();
    for (const { page } of this.ledger.permanent()) kept.set(group(page), (kept.get(group(page)) ?? 0) + 1);
    return at.map((i) => ({ from: titleOf(this.zim.guide[this.steps[i]!]!.slice(1)), permanent: kept.get(i) ?? 0 }));
  }

  map() {
    const n = this.perSquare;
    const starts = Array.from({ length: Math.ceil(this.steps.length / n) }, (_, i) => i * n);
    return this.squares(starts, (page) => Math.floor(this.stepOf(page) / n) * n);
  }

  mapArea(square: number) {
    const n = this.perSquare;
    const at = this.steps.map((_, i) => i).slice(square * n, (square + 1) * n);
    return at.length ? this.squares(at, (page) => this.stepOf(page)) : null;
  }

  async mapArticles(square: number, part: number) {
    const n = this.perSquare;
    const step = part < n ? this.steps[square * n + part] : undefined;
    if (step === undefined) return null;
    const entries = await this.zim.range(step * GUIDE_STEP, GUIDE_STEP);
    return entries.filter(this.isArticle).map((e) => ({
      page: e.path,
      title: titleOf(e.path),
      by: this.ledger.isPermanent(e.path) ? [...new Set(this.ledger.claimsOf(e.path).map((c) => c.by))] : null,
    }));
  }
}
