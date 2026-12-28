/**
 * Just enough CBOR for inscription metadata: one map from short names to text
 * or whole numbers, which ordinals explorers show next to an inscription.
 */

export type Metadata = Record<string, string | number>;

const TEXT = 3;
const MAP = 5;

function head(major: number, n: number): number[] {
  if (n < 24) return [(major << 5) | n];
  if (n < 0x100) return [(major << 5) | 24, n];
  if (n < 0x10000) return [(major << 5) | 25, n >> 8, n & 0xff];
  if (n <= 0xffffffff) return [(major << 5) | 26, n >>> 24, (n >> 16) & 0xff, (n >> 8) & 0xff, n & 0xff];
  throw new Error('number too large for metadata');
}

export function encodeMetadata(data: Metadata): Uint8Array {
  const text = (s: string) => {
    const bytes = new TextEncoder().encode(s);
    return [...head(TEXT, bytes.length), ...bytes];
  };
  const entries = Object.entries(data);
  const out = head(MAP, entries.length);
  for (const [key, value] of entries) {
    if (typeof value === 'number' && !(Number.isSafeInteger(value) && value >= 0)) {
      throw new Error('metadata numbers must be whole and positive');
    }
    out.push(...text(key), ...(typeof value === 'number' ? head(0, value) : text(value)));
  }
  return Uint8Array.from(out);
}

/** Null for anything this module would not have written: metadata on a chain can be any bytes. */
export function decodeMetadata(bytes: Uint8Array): Metadata | null {
  let at = 0;
  const read = (): [major: number, n: number] => {
    const first = bytes[at++];
    if (first === undefined) throw new Error('cut off');
    let n = first & 31;
    if (n >= 24) {
      const size = { 24: 1, 25: 2, 26: 4 }[n];
      if (!size || at + size > bytes.length) throw new Error('not supported');
      n = 0;
      for (let i = 0; i < size; i++) n = n * 256 + bytes[at++]!;
    }
    return [first >> 5, n];
  };
  const text = (n: number) => {
    if (at + n > bytes.length) throw new Error('cut off');
    at += n;
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(at - n, at));
  };
  try {
    const [major, count] = read();
    if (major !== MAP || count > 32) return null;
    const out: Metadata = Object.create(null);
    for (let i = 0; i < count; i++) {
      const [keyMajor, keyLength] = read();
      if (keyMajor !== TEXT) return null;
      const key = text(keyLength);
      const [valueMajor, n] = read();
      if (valueMajor === TEXT) out[key] = text(n);
      else if (valueMajor === 0) out[key] = n;
      else return null;
    }
    return at === bytes.length ? out : null;
  } catch {
    return null;
  }
}
