import { randomBytes } from 'node:crypto';
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { decodeMetadata, landsAt, readInscription } from '@perm/inscribe';
import { PIECE_TYPE } from '../shared/format';
import { ANONYMOUS, PROJECT, shownName } from '../shared/names';
import { pieces, sha256 } from './article';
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

export const METADATA_APP = 'permwiki';

export class ClaimError extends Error {}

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

  /** Remove articles that were frozen for a payment that never came. */
  purge() {
    const keep = new Set([...this.claims.keys(), ...this.holds.keys()].map(this.path));
    for (const name of readdirSync(this.articles)) {
      const path = join(this.articles, name);
      if (keep.has(path) || Date.now() - statSync(path).mtimeMs < UNPAID_MS) continue;
      rmSync(path);
      this.manifests.clear();
    }
  }

  // --- Who made what ------------------------------------------------------------

  claimsOf = (page: string): Claim[] =>
    [...(this.claims.get(page)?.values() ?? [])]
      .sort((a, b) => a.piece - b.piece)
      .map((c) => (this.hiddenNames.includes(c.by) ? { ...c, by: ANONYMOUS } : c));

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

  /** Check an inscription on the network and record it. Only the exact bytes count. */
  async claim(txid: string): Promise<Claim> {
    const txHex = await this.network.txHex(txid);
    const found = readInscription(txHex);
    const meta = found?.metadata && decodeMetadata(found.metadata);
    if (!found || !meta || meta.app !== METADATA_APP || found.contentType !== PIECE_TYPE) {
      throw new ClaimError('this transaction holds no piece of the wiki');
    }
    const { page, piece } = meta;
    if (typeof page !== 'string' || typeof piece !== 'number') throw new ClaimError('the inscription does not say which piece it is');
    const want = this.manifest(page)?.pieces[piece - 1];
    if (!want || want !== sha256(found.body)) throw new ClaimError('the inscription does not match the article');
    const before = this.claims.get(page)?.get(piece);
    if (before) {
      if (before.txid === txid) return before;
      throw new ClaimError('this piece is permanent already');
    }
    const project = this.projectAddresses.some((a) => landsAt('litecoin', txHex, a));
    const claim: Claim = {
      page,
      piece,
      txid,
      by: project ? PROJECT : shownName(meta.by),
      at: new Date().toISOString(),
      confirmed: false,
    };
    this.record({ type: 'claim', ...claim });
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
