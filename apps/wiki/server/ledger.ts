import { randomBytes } from 'node:crypto';
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { decodeMetadata, landingAddress, landsAt, paidFrom, readInscription } from '@perm/inscribe';
import { PIECE_BYTES, PIECE_TYPE } from '../shared/format';
import { ANONYMOUS, PROJECT, shownName } from '../shared/names';
import { pieces, sha256 } from './article';
import type { Done } from './latest';
import type { Litecoin } from './litecoin';

/**
 * Who made which piece permanent. Everything here can be worked out again from
 * the chain: each inscription names its article, its piece and its maker. The
 * ledger is the shortcut, one JSON line per event in the data folder.
 *
 * An article somebody starts to pay for is frozen: its bytes are written to
 * disk and used from then on, so a later version of this code can never
 * change what a fingerprint was made of.
 */

export interface Claim {
  page: string;
  piece: number;
  txid: string;
  by: string;
  at: string;
  confirmed: boolean;
  /** Address the inscription was sent to. Kept for the dashboard, not handed out with articles. */
  to?: string;
  /** Transaction that paid for it: the same for everything in one payment. Not handed out either. */
  from?: string;
}

/** An article a wallet helped to make permanent. */
export interface Kept {
  page: string;
  /** Names it was done under. */
  by: string[];
  pieces: number;
  bytes: number;
  at: string;
  /** The wallet's first inscription of it. */
  txid: string;
}

export interface Manifest {
  size: number;
  /** SHA-256 of each piece. */
  pieces: string[];
}

type Event =
  | ({ type: 'claim' } & Claim)
  | { type: 'confirmed'; page: string; piece: number }
  | { type: 'dropped'; page: string; piece: number };

const HOLD_MS = 30 * 60_000;
/** An unconfirmed inscription the network has forgotten for this long never happened. */
const FORGET_MS = 48 * 3_600_000;

const UNPAID_MS = 30 * 86_400_000;
/** Most disk space for articles nobody has paid for yet. */
const UNPAID_BYTES = 400_000_000;

export const METADATA_APP = 'permwiki';

export class ClaimError extends Error {}
export class NoRoom extends Error {}

export class Ledger {
  private readonly claims = new Map<string, Map<number, Claim>>();
  private readonly manifests = new Map<string, Manifest>();
  private readonly holds = new Map<string, { token: string; until: number }>();
  private readonly file: string;
  private readonly articles: string;

  constructor(
    folder: string,
    private readonly network: Litecoin,
    /** Addresses whose inscriptions are shown under the project's own name. */
    private readonly projectAddresses: string[] = [],
    /** Names the operator does not show. What is on chain stays as it is. */
    private readonly hiddenNames: string[] = [],
    private readonly unpaidBytes = UNPAID_BYTES,
    /** Address that keeps inscriptions for sponsors who don't want them. It belongs to nobody in particular. */
    private readonly sponsorAddress?: string,
  ) {
    this.file = join(folder, 'ledger.jsonl');
    this.articles = join(folder, 'articles');
    mkdirSync(this.articles, { recursive: true });
    if (!existsSync(this.file)) return;
    for (const line of readFileSync(this.file, 'utf8').split('\n')) {
      if (!line) continue;
      try {
        this.apply(JSON.parse(line) as Event);
      } catch {
        // A line cut off by a crash: the chain still has it.
        console.warn('skipped an unreadable ledger line');
      }
    }
  }

  private path = (page: string) => join(this.articles, `${sha256(Buffer.from(page))}.bin`);

  private apply(e: Event) {
    if (e.type === 'claim') {
      const { type: _, ...claim } = e;
      if (!this.claims.has(e.page)) this.claims.set(e.page, new Map());
      this.claims.get(e.page)!.set(e.piece, claim);
      return;
    }
    const of = this.claims.get(e.page);
    const claim = of?.get(e.piece);
    if (!of || !claim) return;
    if (e.type === 'confirmed') claim.confirmed = true;
    else {
      of.delete(e.piece);
      if (of.size === 0) this.claims.delete(e.page);
    }
  }

  private record(e: Event) {
    appendFileSync(this.file, `${JSON.stringify(e)}\n`);
    this.apply(e);
  }

  // --- Frozen articles ----------------------------------------------------------

  frozen(page: string): Buffer | null {
    const path = this.path(page);
    return existsSync(path) ? readFileSync(path) : null;
  }

  freeze(page: string, file: Buffer): Buffer {
    const kept = this.frozen(page);
    if (kept) return kept;
    const path = this.path(page);
    writeFileSync(`${path}.new`, file);
    renameSync(`${path}.new`, path);
    return file;
  }

  /** Fingerprints of a frozen article. */
  manifest(page: string): Manifest | null {
    const known = this.manifests.get(page);
    if (known) return known;
    const file = this.frozen(page);
    if (!file) return null;
    const m = { size: file.length, pieces: pieces(file).map(sha256) };
    this.manifests.set(page, m);
    return m;
  }

  /** Frozen articles without a single claim, oldest first. */
  private unpaid() {
    const paid = new Set([...this.claims.keys()].map(this.path));
    return readdirSync(this.articles)
      .map((name) => join(this.articles, name))
      .filter((path) => !paid.has(path))
      .map((path) => {
        const { size, mtimeMs } = statSync(path);
        return { path, bytes: size, since: mtimeMs };
      })
      .sort((a, b) => a.since - b.since);
  }

  private heldPaths() {
    return new Set([...this.holds.keys()].filter((page) => this.heldBy(page) !== null).map(this.path));
  }

  private remove(path: string) {
    rmSync(path);
    for (const page of this.manifests.keys()) if (this.path(page) === path) this.manifests.delete(page);
  }

  /** Remove articles that were frozen for a payment that never came. */
  purge() {
    const held = this.heldPaths();
    for (const { path, since } of this.unpaid()) {
      if (!held.has(path) && Date.now() - since >= UNPAID_MS) this.remove(path);
    }
  }

  /**
   * Freeze articles that are about to be paid for. When unpaid ones fill their
   * share of the disk, the oldest that nobody holds make room, so the ledger
   * itself can always be written.
   */
  freezeAll(articles: { page: string; file: Buffer }[]) {
    const fresh = articles.filter(({ page }) => !existsSync(this.path(page)));
    if (!fresh.length) return;
    const unpaid = this.unpaid();
    let used = fresh.reduce((n, a) => n + a.file.length, 0) + unpaid.reduce((n, u) => n + u.bytes, 0);
    if (used > this.unpaidBytes) {
      const held = this.heldPaths();
      const free = unpaid.filter((u) => !held.has(u.path));
      if (used - free.reduce((n, u) => n + u.bytes, 0) > this.unpaidBytes) {
        throw new NoRoom('many people are paying right now. please try again in half an hour. nothing was paid.');
      }
      for (const u of free) {
        if (used <= this.unpaidBytes) break;
        this.remove(u.path);
        used -= u.bytes;
      }
    }
    for (const { page, file } of fresh) this.freeze(page, file);
  }

  // --- Who made what ------------------------------------------------------------

  claimsOf = (page: string): Claim[] =>
    [...(this.claims.get(page)?.values() ?? [])]
      .sort((a, b) => a.piece - b.piece)
      .map(({ to: _, from: __, ...c }) => (this.hiddenNames.includes(c.by) ? { ...c, by: ANONYMOUS } : c));

  isPermanent(page: string): boolean {
    const have = this.claims.get(page)?.size ?? 0;
    return have > 0 && have === this.manifest(page)?.pieces.length;
  }

  /** Every article with all its pieces on chain, newest first. */
  permanent(): { page: string; by: string[]; pieces: number; at: string }[] {
    return [...this.claims.keys()]
      .filter((page) => this.isPermanent(page))
      .map((page) => {
        const all = this.claimsOf(page);
        const at = all.reduce((latest, c) => (c.at > latest ? c.at : latest), '');
        return { page, by: [...new Set(all.map((c) => c.by))], pieces: all.length, at };
      })
      .sort((a, b) => (a.at < b.at ? 1 : -1));
  }

  /** Articles whose every piece is in a block, for announcements. */
  settled(): Done[] {
    return [...this.claims.keys()]
      .filter((page) => this.isPermanent(page) && this.claimsOf(page).every((c) => c.confirmed))
      .map((page) => {
        const all = this.claimsOf(page);
        const last = all.reduce((a, b) => (b.at > a.at ? b : a));
        const claim = this.claims.get(page)!.get(last.piece)!;
        // Sponsors share an address, so there the payment tells them apart.
        const to = claim.to === this.sponsorAddress ? claim.from : claim.to;
        return { page, by: last.by, to, pieces: all.length, bytes: this.manifest(page)!.size, at: last.at, txid: all[0]!.txid };
      });
  }

  /** What one wallet made permanent, newest first, and its place among all wallets. */
  wallet(address: string): { articles: Kept[]; place: number; wallets: number } {
    const counts = new Map<string, number>();
    const articles: Kept[] = [];
    for (const [page, claims] of this.claims) {
      if (!this.isPermanent(page)) continue;
      const all = [...claims.values()];
      for (const to of new Set(all.map((c) => c.to))) if (to && to !== this.sponsorAddress) counts.set(to, (counts.get(to) ?? 0) + 1);
      const own = new Set(all.filter((c) => c.to === address).map((c) => c.piece));
      if (!own.size) continue;
      const mine = this.claimsOf(page).filter((c) => own.has(c.piece));
      const { size } = this.manifest(page)!;
      articles.push({
        page,
        by: [...new Set(mine.map((c) => c.by))],
        pieces: mine.length,
        bytes: mine.reduce((n, c) => n + Math.min(PIECE_BYTES, size - (c.piece - 1) * PIECE_BYTES), 0),
        at: mine.reduce((latest, c) => (c.at > latest ? c.at : latest), ''),
        txid: mine[0]!.txid,
      });
    }
    const count = articles.length;
    return {
      articles: articles.sort((a, b) => (a.at < b.at ? 1 : -1)),
      place: count && address !== this.sponsorAddress ? 1 + [...counts.values()].filter((n) => n > count).length : 0,
      wallets: counts.size,
    };
  }

  // --- Holds: nobody should pay for a piece someone else is paying for ------------

  private heldBy(page: string): string | null {
    const hold = this.holds.get(page);
    if (!hold) return null;
    if (hold.until > Date.now()) return hold.token;
    this.holds.delete(page);
    return null;
  }

  isHeld = (page: string, token?: string) => {
    const by = this.heldBy(page);
    return by !== null && by !== token;
  };

  holdsAlready = (page: string, token?: string) => token !== undefined && this.heldBy(page) === token;

  /** Hold articles while they are paid for, or renew a hold. Null when one is taken. */
  hold(pages: string[], token = randomBytes(16).toString('hex')): { token: string; until: number } | null {
    if (pages.some((p) => this.isHeld(p, token) || this.isPermanent(p))) return null;
    const until = Date.now() + HOLD_MS;
    for (const page of pages) this.holds.set(page, { token, until });
    return { token, until };
  }

  release(token: string) {
    for (const [page, hold] of this.holds) if (hold.token === token) this.holds.delete(page);
  }

  // --- From the chain -------------------------------------------------------------

  /**
   * Check an inscription on the network and record it. Only the exact bytes
   * count. `rebuild` gives an article that is not frozen any more, and
   * `onFirst` is told when the inscription was not known before.
   */
  async claim(txid: string, rebuild?: (page: string) => Promise<Buffer | null>, onFirst?: () => void): Promise<Claim> {
    const txHex = await this.network.txHex(txid);
    const found = readInscription(txHex);
    const meta = found?.metadata && decodeMetadata(found.metadata);
    if (!found || !meta || meta.app !== METADATA_APP || found.contentType !== PIECE_TYPE) {
      throw new ClaimError('this transaction holds no piece of the wiki');
    }
    const { page, piece } = meta;
    if (typeof page !== 'string' || typeof piece !== 'number') throw new ClaimError('the inscription does not say which piece it is');
    const file = this.frozen(page) ?? (await rebuild?.(page)) ?? null;
    const want = (this.manifest(page)?.pieces ?? (file ? pieces(file).map(sha256) : []))[piece - 1];
    if (!want || want !== sha256(found.body)) throw new ClaimError('the inscription does not match the article');
    const before = this.claims.get(page)?.get(piece);
    if (before) {
      if (before.txid === txid) return before;
      throw new ClaimError('this piece is permanent already');
    }
    this.freeze(page, file!);
    const project = this.projectAddresses.some((a) => landsAt('litecoin', txHex, a));
    const claim: Claim = {
      page,
      piece,
      txid,
      by: project ? PROJECT : shownName(meta.by),
      at: new Date().toISOString(),
      confirmed: false,
      to: landingAddress('litecoin', txHex) ?? undefined,
      from: paidFrom(txHex),
    };
    this.record({ type: 'claim', ...claim });
    onFirst?.();
    return claim;
  }

  /** Follow inscriptions until they are in a block. Called every minute. */
  async refresh(): Promise<void> {
    const open = [...this.claims.values()].flatMap((m) => [...m.values()]).filter((c) => !c.confirmed);
    for (const c of open) {
      const { page, piece } = c;
      try {
        const confirmed = await this.network.confirmed(c.txid);
        if (confirmed) this.record({ type: 'confirmed', page, piece });
        else if (confirmed === null && Date.now() - Date.parse(c.at) > FORGET_MS) this.record({ type: 'dropped', page, piece });
      } catch {
        // The explorer is unreachable: try again next time.
        return;
      }
    }
  }
}
