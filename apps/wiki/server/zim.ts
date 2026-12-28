import { zstdDecompressSync } from 'node:zlib';
import { Lru } from './lru';
import type { Source } from './source';

/**
 * Reads single entries out of a ZIM file, the offline Wikipedia packages made
 * by Kiwix, without downloading the rest of it. Entries are sorted by path, so
 * one is found by halving the range. The guide (every 512th path) skips
 * almost all of those steps.
 */

const MAGIC = 72173914;
const REDIRECT = 0xffff;
const CONTENT = 'C';
const CLUSTER_CACHE_BYTES = 160 << 20;
/** Bytes read at once for one directory entry. Longer paths are read again. */
const ENTRY_BYTES = 512;

export const GUIDE_STEP = 512;

export interface Entry {
  /** Position in the sorted directory. */
  rank: number;
  namespace: string;
  path: string;
  title: string;
  /** Set on redirects: rank of the entry it leads to. */
  target?: number;
  mime: string;
  cluster: number;
  blob: number;
}

export interface Zim {
  count: number;
  find(path: string): Promise<Entry | null>;
  /** Entries from `path` on, in order. */
  from(path: string, limit: number): Promise<Entry[]>;
  range(rank: number, limit: number): Promise<Entry[]>;
  resolve(entry: Entry): Promise<Entry | null>;
  read(entry: Entry): Promise<Buffer>;
  /** Path of every 512th entry; empty when the package came without a guide. */
  guide: string[];
}

export async function openZim(source: Source, guide: string[] = []): Promise<Zim> {
  const head = await source.read(0, 80);
  if (head.readUInt32LE(0) !== MAGIC) throw new Error('this is not a ZIM file');
  const at = (offset: number) => Number(head.readBigUInt64LE(offset));
  const count = head.readUInt32LE(24);
  const clusterCount = head.readUInt32LE(28);
  const [paths, clusterTable, mimeTable, checksum] = [at(32), at(48), at(56), at(72)];

  if (guide.length && guide.length !== Math.ceil(count / GUIDE_STEP)) {
    throw new Error('the guide does not belong to this package');
  }

  const mimes = (await source.read(mimeTable, 4096)).toString('utf8').split('\0\0')[0]!.split('\0');
  const table = await source.read(clusterTable, clusterCount * 8);
  const clusters = Array.from({ length: clusterCount }, (_, i) => Number(table.readBigUInt64LE(i * 8)));
  const bounds = [...clusters, checksum].sort((a, b) => a - b);
  const endOf = new Map(bounds.slice(0, -1).map((start, i) => [start, bounds[i + 1]!]));

  function parse(rank: number, buf: Buffer): Entry | null {
    const mime = buf.readUInt16LE(0);
    const redirect = mime === REDIRECT;
    const start = redirect ? 12 : 16;
    const pathEnd = buf.indexOf(0, start);
    const titleEnd = pathEnd < 0 ? -1 : buf.indexOf(0, pathEnd + 1);
    if (titleEnd < 0) return null;
    const path = buf.toString('utf8', start, pathEnd);
    return {
      rank,
      namespace: String.fromCharCode(buf[3]!),
      path,
      title: buf.toString('utf8', pathEnd + 1, titleEnd) || path,
      ...(redirect ? { target: buf.readUInt32LE(8) } : {}),
      mime: redirect ? '' : (mimes[mime] ?? ''),
      cluster: redirect ? 0 : buf.readUInt32LE(8),
      blob: redirect ? 0 : buf.readUInt32LE(12),
    };
  }

  // The directory is read in fixed groups, so neighbours come from the cache.
  const GROUP = GUIDE_STEP;
  const groups = new Lru<Entry[]>(500);
  const group = (n: number) =>
    groups.get(String(n), async () => {
      const first = n * GROUP;
      const size = Math.min(GROUP, count - first);
      const pointers = await source.read(paths + first * 8, size * 8);
      const offsets = Array.from({ length: size }, (_, i) => Number(pointers.readBigUInt64LE(i * 8)));
      const low = Math.min(...offsets);
      const high = Math.max(...offsets);
      const read = (offset: number, bytes: number) => source.read(offset, Math.min(bytes, source.size - offset));
      // Entries normally sit side by side; read them one by one if they do not.
      const together = high - low < GROUP * 4096;
      const block = together ? await read(low, high - low + ENTRY_BYTES) : null;
      return Promise.all(
        offsets.map(async (offset, i) => {
          const found =
            (block && parse(first + i, block.subarray(offset - low))) ??
            parse(first + i, await read(offset, ENTRY_BYTES)) ??
            parse(first + i, await read(offset, 16 * ENTRY_BYTES));
          if (!found) throw new Error(`entry ${first + i} cannot be read`);
          return found;
        }),
      );
    });
  const entry = async (rank: number) => (await group(Math.floor(rank / GROUP)))[rank % GROUP]!;

  const compare = (a: string, b: string) => Buffer.compare(Buffer.from(a), Buffer.from(b));

  /** Rank of the first content entry whose path is not before `path`. */
  async function lowerBound(path: string): Promise<number> {
    let low = 0;
    let high = count;
    if (guide.length) {
      let a = 0;
      let b = guide.length;
      while (a < b) {
        const mid = (a + b) >> 1;
        if (compare(guide[mid]!, CONTENT + path) < 0) a = mid + 1;
        else b = mid;
      }
      low = Math.max(0, (a - 1) * GUIDE_STEP);
      high = Math.min(count, a * GUIDE_STEP + 1);
    }
    while (low < high) {
      const mid = (low + high) >> 1;
      const e = await entry(mid);
      if (compare(e.namespace + e.path, CONTENT + path) < 0) low = mid + 1;
      else high = mid;
    }
    return low;
  }

  async function range(rank: number, limit: number): Promise<Entry[]> {
    const end = Math.min(count, rank + limit);
    if (end <= rank) return [];
    const numbers: number[] = [];
    for (let n = Math.floor(rank / GROUP); n * GROUP < end; n++) numbers.push(n);
    const all = (await Promise.all(numbers.map(group))).flat();
    return all.filter((e) => e.rank >= rank && e.rank < end);
  }

  const open = new Lru<{ body: Buffer; offsets: number[] }>(CLUSTER_CACHE_BYTES, (c) => c.body.length);
  const cluster = (n: number) =>
    open.get(String(n), async () => {
      const start = clusters[n]!;
      const raw = await source.read(start, endOf.get(start)! - start);
      const kind = raw[0]! & 15;
      if (kind !== 1 && kind !== 5) throw new Error(`cluster ${n} uses an unknown compression`);
      const body = kind === 5 ? zstdDecompressSync(raw.subarray(1)) : raw.subarray(1);
      const wide = (raw[0]! & 16) !== 0;
      const offset = (i: number) => (wide ? Number(body.readBigUInt64LE(i * 8)) : body.readUInt32LE(i * 4));
      const offsets = Array.from({ length: offset(0) / (wide ? 8 : 4) }, (_, i) => offset(i));
      return { body, offsets };
    });

  // Images are stored without compression, so one can be read without its neighbours.
  const TABLE_BYTES = 8_192;
  const tables = new Lru<Buffer>(16 << 20, (t) => t.length);
  async function lone(e: Entry): Promise<Buffer | null> {
    const start = clusters[e.cluster]!;
    const room = endOf.get(start)! - start;
    const table = await tables.get(String(e.cluster), () => source.read(start, Math.min(TABLE_BYTES, room)));
    const at = 1 + e.blob * 4;
    if (table[0] !== 1 || at + 8 > table.length) return null;
    const [from, to] = [table.readUInt32LE(at), table.readUInt32LE(at + 4)];
    return 1 + to <= table.length ? table.subarray(1 + from, 1 + to) : source.read(start + 1 + from, to - from);
  }

  return {
    count,
    guide,
    range,
    async find(path) {
      const rank = await lowerBound(path);
      if (rank >= count) return null;
      const e = await entry(rank);
      return e.namespace === CONTENT && e.path === path ? e : null;
    },
    from: async (path, limit) => range(await lowerBound(path), limit),
    async resolve(e) {
      let at = e;
      for (let hops = 0; at.target !== undefined; hops++) {
        if (hops === 5) return null;
        at = await entry(at.target);
      }
      return at;
    },
    async read(e) {
      const alone = e.mime.startsWith('image/') && (await lone(e));
      if (alone) return alone;
      const { body, offsets } = await cluster(e.cluster);
      return body.subarray(offsets[e.blob]!, offsets[e.blob + 1]!);
    },
  };
}
