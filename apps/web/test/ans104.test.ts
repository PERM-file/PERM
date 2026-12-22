import { secp256k1 } from '@noble/curves/secp256k1.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { keccak_256 } from '@noble/hashes/sha3.js';
import { bytesToHex, hexToBytes } from '@noble/hashes/utils.js';
import { describe, expect, it } from 'vitest';
import { createDataItem, deepHash, oneTimeKey, serializeTags, type Tag } from '../src/ans104';

const TAGS: Tag[] = [
  { name: 'Content-Type', value: 'text/plain' },
  { name: 'App-Name', value: 'PERM' },
  // 64 characters: its length needs a two-byte varint.
  { name: 'File-SHA-256', value: 'a'.repeat(64) },
  { name: 'Note', value: 'unicode ✓ ünïcødé' },
];

const pattern = (n: number) => Uint8Array.from({ length: n }, (_, i) => (i * 7 + 3) % 256);

/**
 * Made once with the reference implementation, @dha-team/arbundles 1.2.0
 * (createData + EthereumSigner, each item checked with isValid()). Signing is
 * deterministic (RFC 6979), so the same key, tags and data must give the very
 * same bytes. The library itself is not a dependency: it pulls in outdated
 * crypto packages.
 */
const REFERENCE = [
  { key: '0101010101010101010101010101010101010101010101010101010101010101', size: 0, tagged: true, id: 'ScKjLyadXyrlNpPLVqAjs6urk0uqZGIcm5pVV13lF2I', itemSha256: '0800432fe8cf8854b0eb901d9c95ee246fdc43c25de99f605f495f5a5c5f03a6', itemBytes: 298 },
  { key: '0101010101010101010101010101010101010101010101010101010101010101', size: 5, tagged: true, id: '9EmsRct4tB1x1d3dJv_K6qJfwnD_e9cQqcLo4cNZE70', itemSha256: 'f77e9459e626cbb15cf7f78604e4e845d963b9059ba7bdfc1f7169ce2242cbb6', itemBytes: 303 },
  { key: 'fefefefefefefefefefefefefefefefe0f0f0f0f0f0f0f0f0f0f0f0f0f0f0f0f', size: 1000, tagged: true, id: 'n5vjpyLeEJ9Qe10Pl4HvW-xN-Oosk4csp-UDAp0IGTU', itemSha256: '28131a9c97d596e7f487377d77a38b34171a81c55c19e35288d3b82a91525f99', itemBytes: 1298 },
  { key: 'fefefefefefefefefefefefefefefefe0f0f0f0f0f0f0f0f0f0f0f0f0f0f0f0f', size: 107520, tagged: true, id: 'IHlAJCnn8pTg9p5FseO32bBQltMPLi-ibjBeKIv-pbM', itemSha256: '19f1ed09448db4043aba1f5a0a8a91252d1608460a75380bd238bbaee804166d', itemBytes: 107818 },
  { key: '0101010101010101010101010101010101010101010101010101010101010101', size: 3, tagged: false, id: 'asjnJBSHCCsGjQCuVsL_4UddWBWvITO03d3aPGkLT30', itemSha256: '47992d8595076f304cfa20d6729c15297311f553113b3049b6bb01aa577bb331', itemBytes: 153 },
];

describe('ANS-104 data items', () => {
  it.each(REFERENCE)('match the reference implementation byte for byte ($size bytes)', (ref) => {
    const item = createDataItem(pattern(ref.size), ref.tagged ? TAGS : [], hexToBytes(ref.key));
    expect(item.id).toBe(ref.id);
    expect(item.bytes.length).toBe(ref.itemBytes);
    expect(bytesToHex(sha256(item.bytes))).toBe(ref.itemSha256);
  });

  it('carries a signature that recovers to its own owner', () => {
    const data = new TextEncoder().encode('hello, forever');
    const { bytes } = createDataItem(data, TAGS, oneTimeKey());
    expect(bytes[0] | (bytes[1] << 8)).toBe(3);
    const signature = bytes.subarray(2, 67);
    const owner = bytes.subarray(67, 132);
    const rawTags = serializeTags(TAGS);
    const enc = new TextEncoder();
    const message = deepHash([
      enc.encode('dataitem'), enc.encode('1'), enc.encode('3'),
      owner, new Uint8Array(0), new Uint8Array(0), rawTags, data,
    ]);
    const digest = keccak_256(new Uint8Array([...enc.encode(`\x19Ethereum Signed Message:\n${message.length}`), ...message]));
    const recovered = Uint8Array.of(signature[64]! - 27, ...signature.subarray(0, 64));
    const pub = secp256k1.recoverPublicKey(recovered, digest, { prehash: false });
    expect(secp256k1.Point.fromBytes(pub).toBytes(false)).toEqual(owner);
  });

  it('encodes tags exactly as the spec\'s Avro schema', () => {
    // count 1 (zig-zag 2), "a" (len 2), "b" (len 2), end of array.
    expect([...serializeTags([{ name: 'a', value: 'b' }])]).toEqual([2, 2, 97, 2, 98, 0]);
    expect(() => serializeTags([{ name: '', value: 'x' }])).toThrow();
  });

  it('makes a new key every time', () => {
    expect(oneTimeKey()).not.toEqual(oneTimeKey());
  });
});

describe('the free-tier margin', () => {
  it('leaves room for the signature and PERM tags', async () => {
    const { ARWEAVE_FREE_BYTES, ARWEAVE_FREE_FILE_BYTES } = await import('@perm/core');
    const tags: Tag[] = [
      { name: 'Content-Type', value: 'application/vnd.openxmlformats-officedocument.presentationml.presentation' },
      { name: 'App-Name', value: 'PERM' },
      { name: 'App-Version', value: '0.1' },
      { name: 'File-SHA-256', value: 'f'.repeat(64) },
    ];
    const item = createDataItem(new Uint8Array(ARWEAVE_FREE_FILE_BYTES), tags, oneTimeKey());
    expect(item.bytes.length).toBeLessThanOrEqual(ARWEAVE_FREE_BYTES);
  });
});
