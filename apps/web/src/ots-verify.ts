import { ripemd160 } from '@noble/hashes/legacy.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { keccak_256 } from '@noble/hashes/sha3.js';
import { hex } from '@scure/base';
import { OTS_HEADER_MAGIC } from '@perm/core';

/**
 * Reading and checking OpenTimestamps proofs (.ots) in the browser, following
 * the format of python-opentimestamps. A proof is a tree: starting from the
 * file's digest, each branch applies operations (append, prepend, hash) until
 * it reaches an attestation, such as "this value is the merkle root of Bitcoin
 * block N" or "pending at this calendar".
 */

export type Attestation =
  | { kind: 'bitcoin'; height: number }
  | { kind: 'litecoin'; height: number }
  | { kind: 'pending'; uri: string }
  | { kind: 'unknown'; tag: Uint8Array; payload: Uint8Array };

export interface Op {
  tag: number;
  arg?: Uint8Array;
}

export interface Stamp {
  msg: Uint8Array;
  attestations: Attestation[];
  next: { op: Op; stamp: Stamp }[];
}

export interface OtsFile {
  hashOp: number;
  digest: Uint8Array;
  stamp: Stamp;
}

const TAG = {
  bitcoin: hex.decode('0588960d73d71901'),
  litecoin: hex.decode('06869a0d73d71b45'),
  pending: hex.decode('83dfe30d2ef90c8e'),
};

const OP_RIPEMD160 = 0x03;
const OP_SHA256 = 0x08;
const OP_KECCAK256 = 0x67;
const OP_APPEND = 0xf0;
const OP_PREPEND = 0xf1;
const OP_REVERSE = 0xf2;
const OP_HEXLIFY = 0xf3;

// SHA-1 is not supported: it is broken, and Bitcoin proofs never use it.
const DIGEST_LENGTH: Record<number, number> = { [OP_RIPEMD160]: 20, [OP_SHA256]: 32, [OP_KECCAK256]: 32 };
const MAX_MSG = 4096;
const MAX_DEPTH = 256;

const same = (a: Uint8Array, b: Uint8Array) => a.length === b.length && a.every((v, i) => v === b[i]);

export function applyOp(op: Op, msg: Uint8Array): Uint8Array {
  let out: Uint8Array;
  switch (op.tag) {
    case OP_RIPEMD160: out = ripemd160(msg); break;
    case OP_SHA256: out = sha256(msg); break;
    case OP_KECCAK256: out = keccak_256(msg); break;
    case OP_APPEND: out = new Uint8Array([...msg, ...op.arg!]); break;
    case OP_PREPEND: out = new Uint8Array([...op.arg!, ...msg]); break;
    case OP_REVERSE: out = msg.slice().reverse(); break;
    case OP_HEXLIFY: out = new TextEncoder().encode(hex.encode(msg)); break;
    default: throw new Error(`unknown operation 0x${op.tag.toString(16)}`);
  }
  if (out.length > MAX_MSG) throw new Error('proof too large');
  return out;
}

// --- Parsing --------------------------------------------------------------------

class Reader {
  i = 0;
  constructor(private readonly b: Uint8Array) {}
  byte(): number {
    if (this.i >= this.b.length) throw new Error('this proof file is cut short');
    return this.b[this.i++]!;
  }
  bytes(n: number): Uint8Array {
    if (this.i + n > this.b.length) throw new Error('this proof file is cut short');
    return this.b.slice(this.i, (this.i += n));
  }
  varuint(): number {
    let v = 0;
    for (let shift = 0; ; shift += 7) {
      const b = this.byte();
      v += (b & 0x7f) * 2 ** shift;
      if (!(b & 0x80)) return v;
      if (shift > 49) throw new Error('number too large in proof');
    }
  }
  varbytes(max = MAX_MSG): Uint8Array {
    const n = this.varuint();
    if (n > max) throw new Error('value too large in proof');
    return this.bytes(n);
  }
  get done() {
    return this.i >= this.b.length;
  }
}

function readAttestation(r: Reader): Attestation {
  const tag = r.bytes(8);
  const raw = r.varbytes(8192);
  const payload = new Reader(raw);
  if (same(tag, TAG.bitcoin)) return { kind: 'bitcoin', height: payload.varuint() };
  if (same(tag, TAG.litecoin)) return { kind: 'litecoin', height: payload.varuint() };
  if (same(tag, TAG.pending)) {
    const uri = new TextDecoder().decode(payload.varbytes(1000));
    if (!/^https:\/\/[a-z0-9.-]+(?::\d+)?$/i.test(uri)) throw new Error('unexpected calendar address in proof');
    return { kind: 'pending', uri };
  }
  return { kind: 'unknown', tag, payload: raw };
}

function readOp(r: Reader, tag: number): Op {
  if (tag === OP_APPEND || tag === OP_PREPEND) return { tag, arg: r.varbytes() };
  if ([OP_RIPEMD160, OP_SHA256, OP_KECCAK256, OP_REVERSE, OP_HEXLIFY].includes(tag)) return { tag };
  throw new Error(`unknown operation 0x${tag.toString(16)} in proof`);
}

export function readStamp(r: Reader, msg: Uint8Array, depth = 0): Stamp {
  if (depth > MAX_DEPTH) throw new Error('proof nested too deeply');
  const stamp: Stamp = { msg, attestations: [], next: [] };
  const one = (tag: number) => {
    if (tag === 0x00) stamp.attestations.push(readAttestation(r));
    else {
      const op = readOp(r, tag);
      stamp.next.push({ op, stamp: readStamp(r, applyOp(op, msg), depth + 1) });
    }
  };
  let tag = r.byte();
  while (tag === 0xff) {
    one(r.byte());
    tag = r.byte();
  }
  one(tag);
  return stamp;
}

/** A calendar's answer to an upgrade request: a timestamp that starts from `msg`. */
export const parseTimestamp = (bytes: Uint8Array, msg: Uint8Array) => readStamp(new Reader(bytes), msg);

export function parseOts(bytes: Uint8Array): OtsFile {
  const r = new Reader(bytes);
  if (bytes.length < OTS_HEADER_MAGIC.length || !same(r.bytes(OTS_HEADER_MAGIC.length), OTS_HEADER_MAGIC)) throw new Error('this is not an OpenTimestamps proof (.ots) file');
  if (r.varuint() !== 1) throw new Error('this proof uses a version PERM cannot read');
  const hashOp = r.byte();
  const length = DIGEST_LENGTH[hashOp];
  if (!length) throw new Error('this proof uses a fingerprint type PERM cannot read');
  const digest = r.bytes(length);
  const stamp = readStamp(r, digest);
  if (!r.done) throw new Error('unexpected data at the end of this proof');
  return { hashOp, digest, stamp };
}

// --- Writing --------------------------------------------------------------------

function varuint(n: number): number[] {
  const out: number[] = [];
  do {
    let b = n % 128;
    n = Math.floor(n / 128);
    if (n > 0) b |= 0x80;
    out.push(b);
  } while (n > 0);
  return out;
}
const varbytes = (b: Uint8Array) => [...varuint(b.length), ...b];

function writeAttestation(a: Attestation): number[] {
  if (a.kind === 'unknown') return [...a.tag, ...varbytes(a.payload)];
  const payload = a.kind === 'pending' ? varbytes(new TextEncoder().encode(a.uri)) : varuint(a.height);
  return [...TAG[a.kind], ...varbytes(Uint8Array.from(payload))];
}

function writeStamp(s: Stamp): number[] {
  const parts: number[][] = [
    ...s.attestations.map((a) => [0x00, ...writeAttestation(a)]),
    ...s.next.map(({ op, stamp }) => [op.tag, ...(op.arg ? varbytes(op.arg) : []), ...writeStamp(stamp)]),
  ];
  if (!parts.length) throw new Error('empty timestamp');
  return parts.flatMap((p, i) => (i < parts.length - 1 ? [0xff, ...p] : p));
}

export function serializeOts(f: OtsFile): Uint8Array {
  return Uint8Array.from([...OTS_HEADER_MAGIC, ...varuint(1), f.hashOp, ...f.digest, ...writeStamp(f.stamp)]);
}

// --- Checking -------------------------------------------------------------------

/** Every attestation in the proof, with the value it attests. */
export function leaves(s: Stamp): { stamp: Stamp; msg: Uint8Array; attestation: Attestation }[] {
  return [
    ...s.attestations.map((attestation) => ({ stamp: s, msg: s.msg, attestation })),
    ...s.next.flatMap((n) => leaves(n.stamp)),
  ];
}

/** Does the proof belong to this file? Compares the file's digest with the proof's. */
export function digestMatches(f: OtsFile, fileSha256: string): boolean | null {
  return f.hashOp === OP_SHA256 ? hex.encode(f.digest) === fileSha256.toLowerCase() : null;
}

export interface BlockFacts {
  merkleRoot: string;
  time: number;
}

const EXPLORERS = { bitcoin: 'https://mempool.space', litecoin: 'https://litecoinspace.org' } as const;

export async function blockAt(chain: 'bitcoin' | 'litecoin', height: number): Promise<BlockFacts> {
  const base = EXPLORERS[chain];
  const hash = (await (await fetch(`${base}/api/block-height/${height}`, { signal: AbortSignal.timeout(15_000) })).text()).trim();
  if (!/^[0-9a-f]{64}$/.test(hash)) throw new Error(`${chain} block ${height} is not known yet`);
  const block = (await (await fetch(`${base}/api/block/${hash}`, { signal: AbortSignal.timeout(15_000) })).json()) as {
    merkle_root: string;
    timestamp: number;
  };
  return { merkleRoot: block.merkle_root, time: block.timestamp };
}

export type Verdict =
  | { kind: 'confirmed'; chain: 'bitcoin' | 'litecoin'; height: number; time: number }
  | { kind: 'pending'; calendars: string[] }
  | { kind: 'mismatch'; chain: 'bitcoin' | 'litecoin'; height: number }
  | { kind: 'none' };

/**
 * The earliest block the proof is anchored in, checked against the block's own
 * merkle root. Explorers report the root in display order, reversed from the
 * bytes the proof commits to.
 */
export async function verifyProof(f: OtsFile, getBlock: typeof blockAt = blockAt): Promise<Verdict> {
  const all = leaves(f.stamp);
  const anchored = all
    .filter((l) => l.attestation.kind === 'bitcoin' || l.attestation.kind === 'litecoin')
    .sort((a, b) => (a.attestation as { height: number }).height - (b.attestation as { height: number }).height);
  let mismatch: Verdict | null = null;
  for (const l of anchored) {
    const a = l.attestation as { kind: 'bitcoin' | 'litecoin'; height: number };
    const block = await getBlock(a.kind, a.height);
    if (l.msg.length === 32 && hex.encode(l.msg.slice().reverse()) === block.merkleRoot.toLowerCase()) {
      return { kind: 'confirmed', chain: a.kind, height: a.height, time: block.time };
    }
    mismatch ??= { kind: 'mismatch', chain: a.kind, height: a.height };
  }
  if (mismatch) return mismatch;
  const calendars = all.flatMap((l) => (l.attestation.kind === 'pending' ? [l.attestation.uri] : []));
  return calendars.length ? { kind: 'pending', calendars } : { kind: 'none' };
}

/**
 * Ask each pending calendar, through PERM's API, whether the proof has reached
 * Bitcoin, and graft any answer into the proof. Returns how many branches grew.
 */
export async function upgradeProof(
  f: OtsFile,
  ask: (calendar: string, commitment: string) => Promise<Uint8Array | null>,
): Promise<number> {
  let grown = 0;
  for (const l of leaves(f.stamp)) {
    if (l.attestation.kind !== 'pending') continue;
    try {
      const answer = await ask(l.attestation.uri, hex.encode(l.msg));
      if (!answer) continue;
      const more = parseTimestamp(answer, l.msg);
      l.stamp.attestations.push(...more.attestations);
      l.stamp.next.push(...more.next);
      grown++;
    } catch {
      // A calendar that cannot answer leaves its branch pending.
    }
  }
  return grown;
}
