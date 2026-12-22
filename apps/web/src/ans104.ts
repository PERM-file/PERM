import { secp256k1 } from '@noble/curves/secp256k1.js';
import { sha256, sha384 } from '@noble/hashes/sha2.js';
import { keccak_256 } from '@noble/hashes/sha3.js';

/**
 * Minimal ANS-104 data items signed with an Ethereum (secp256k1) key: the
 * format Arweave bundlers such as Turbo accept. Spec:
 * https://github.com/ArweaveTeam/arweave-standards/blob/master/ans/ANS-104.md
 */

export interface Tag {
  name: string;
  value: string;
}

/** ANS-104 signature type 3: Ethereum. 65-byte signature, 65-byte public key. */
const SIG_TYPE = 3;
const SIG_LENGTH = 65;
const OWNER_LENGTH = 65;

const utf8 = new TextEncoder();

function concat(parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

/** Avro zig-zag varint, as ANS-104 tags use. */
function avroLong(n: number): number[] {
  let m = n >= 0 ? n * 2 : -n * 2 - 1;
  const out: number[] = [];
  do {
    let byte = m % 128;
    m = Math.floor(m / 128);
    if (m > 0) byte |= 0x80;
    out.push(byte);
  } while (m > 0);
  return out;
}

/** Tags as an Avro array of {name: bytes, value: bytes}. */
export function serializeTags(tags: Tag[]): Uint8Array {
  if (tags.length === 0) return new Uint8Array(0);
  const out: number[] = [...avroLong(tags.length)];
  for (const { name, value } of tags) {
    for (const s of [name, value]) {
      const b = utf8.encode(s);
      if (b.length === 0) throw new Error('tag names and values cannot be empty');
      out.push(...avroLong(b.length), ...b);
    }
  }
  out.push(0);
  return new Uint8Array(out);
}

function le(n: number, bytes: number): Uint8Array {
  const out = new Uint8Array(bytes);
  for (let i = 0; i < bytes; i++) {
    out[i] = n % 256;
    n = Math.floor(n / 256);
  }
  return out;
}

type Chunk = Uint8Array | Chunk[];

/** Arweave's deep hash: SHA-384 over a tagged tree of byte strings. */
export function deepHash(chunk: Chunk): Uint8Array {
  if (Array.isArray(chunk)) {
    let acc = sha384(concat([utf8.encode('list'), utf8.encode(String(chunk.length))]));
    for (const c of chunk) acc = sha384(concat([acc, deepHash(c)]));
    return acc;
  }
  const tag = sha384(concat([utf8.encode('blob'), utf8.encode(String(chunk.length))]));
  return sha384(concat([tag, sha384(chunk)]));
}

/** The message an Ethereum wallet signs: EIP-191 "personal_sign". */
function personalMessageHash(message: Uint8Array): Uint8Array {
  const prefix = utf8.encode(`\x19Ethereum Signed Message:\n${message.length}`);
  return keccak_256(concat([prefix, message]));
}

const base64url = (b: Uint8Array) =>
  btoa(String.fromCharCode(...b))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');

/** secp256k1 group order: a private key must be below it. */
const N = secp256k1.Point.CURVE().n;

/**
 * A fresh key for one upload. It is never stored or sent anywhere, so once the
 * page closes nothing can be signed in its name again.
 */
export function oneTimeKey(): Uint8Array {
  for (;;) {
    const key = crypto.getRandomValues(new Uint8Array(32));
    const k = BigInt(`0x${Array.from(key, (b) => b.toString(16).padStart(2, '0')).join('')}`);
    if (k > 0n && k < N) return key;
  }
}

export interface DataItem {
  /** The item's id: base64url SHA-256 of its signature. Also its Arweave address. */
  id: string;
  bytes: Uint8Array;
}

/** Build and sign one data item holding `data`, with no target and no anchor. */
export function createDataItem(data: Uint8Array, tags: Tag[], privateKey: Uint8Array): DataItem {
  const owner = secp256k1.getPublicKey(privateKey, false);
  if (owner.length !== OWNER_LENGTH) throw new Error('unexpected public key length');
  const rawTags = serializeTags(tags);
  const empty = new Uint8Array(0);

  const message = deepHash([
    utf8.encode('dataitem'),
    utf8.encode('1'),
    utf8.encode(String(SIG_TYPE)),
    owner,
    empty, // target
    empty, // anchor
    rawTags,
    data,
  ]);
  // The digest is already keccak-256: sign it as is. 'recovered' puts the recovery byte first.
  const rec = secp256k1.sign(personalMessageHash(message), privateKey, { prehash: false, format: 'recovered' });
  const signature = concat([rec.subarray(1), new Uint8Array([rec[0]! + 27])]);
  if (signature.length !== SIG_LENGTH) throw new Error('unexpected signature length');

  const bytes = concat([
    le(SIG_TYPE, 2),
    signature,
    owner,
    new Uint8Array([0]), // no target
    new Uint8Array([0]), // no anchor
    le(tags.length, 8),
    le(rawTags.length, 8),
    rawTags,
    data,
  ]);
  return { id: base64url(sha256(signature)), bytes };
}
