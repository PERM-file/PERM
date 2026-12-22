import { readFileSync } from 'node:fs';
import { sha256 } from '@noble/hashes/sha2.js';
import { hex } from '@scure/base';
import { buildOtsFile, prepareOtsSubmission } from '@perm/core';
import { describe, expect, it } from 'vitest';
import { digestMatches, leaves, parseOts, serializeOts, upgradeProof, verifyProof, type BlockFacts } from '../src/ots-verify';

const fixture = (name: string) => new Uint8Array(readFileSync(new URL(`./fixtures/${name}`, import.meta.url)));

// The example proof from the OpenTimestamps client: "Hello World!\n", in Bitcoin block 358,391.
const helloOts = fixture('hello-world.txt.ots');
const helloSha = hex.encode(sha256(fixture('hello-world.txt')));
const BLOCK_358391: BlockFacts = { merkleRoot: '8a1b66ecb7cbd07d8139a7e7d7f2c41aab1f5009b8364aaf61d03ad245e47e00', time: 1432827678 };
const blocks = (facts: BlockFacts) => async (chain: string, height: number) => {
  if (chain !== 'bitcoin' || height !== 358391) throw new Error(`unexpected block ${chain} ${height}`);
  return facts;
};

const PENDING_TAG = '83dfe30d2ef90c8e';
const BITCOIN_TAG = '0588960d73d71901';
const varbytes = (h: string) => (h.length / 2).toString(16).padStart(2, '0') + h;
const calendar = 'https://alice.btc.calendar.opentimestamps.org';
const pendingAttestation = () => {
  const uri = hex.encode(new TextEncoder().encode(calendar));
  return `00${PENDING_TAG}${varbytes(varbytes(uri))}`;
};

describe('OpenTimestamps proofs', () => {
  it('reads the reference proof and finds it belongs to the file', () => {
    const f = parseOts(helloOts);
    expect(digestMatches(f, helloSha)).toBe(true);
    expect(digestMatches(f, 'ab'.repeat(32))).toBe(false);
    expect(leaves(f.stamp).map((l) => l.attestation.kind)).toContain('bitcoin');
  });

  it('writes a proof back byte for byte', () => {
    expect(hex.encode(serializeOts(parseOts(helloOts)))).toBe(hex.encode(helloOts));
  });

  it('confirms it against the block merkle root', async () => {
    expect(await verifyProof(parseOts(helloOts), blocks(BLOCK_358391))).toEqual({
      kind: 'confirmed',
      chain: 'bitcoin',
      height: 358391,
      time: 1432827678,
    });
  });

  it('rejects it when the block says otherwise', async () => {
    const wrong = { ...BLOCK_358391, merkleRoot: '00'.repeat(32) };
    expect(await verifyProof(parseOts(helloOts), blocks(wrong))).toEqual({ kind: 'mismatch', chain: 'bitcoin', height: 358391 });
  });

  it('refuses files that are not proofs, or are cut short', () => {
    expect(() => parseOts(new TextEncoder().encode('hello'))).toThrow(/not an OpenTimestamps proof/);
    expect(() => parseOts(helloOts.slice(0, helloOts.length - 3))).toThrow(/cut short/);
  });

  it('reads a fresh PERM proof as pending, then completes it from the calendar', async () => {
    const digest = sha256(new TextEncoder().encode('a file'));
    const submission = await prepareOtsSubmission(digest, new Uint8Array(16).fill(7));
    const ots = buildOtsFile(submission, hex.decode(pendingAttestation()));
    const f = parseOts(ots);
    expect(digestMatches(f, hex.encode(digest))).toBe(true);
    expect(await verifyProof(f, blocks(BLOCK_358391))).toEqual({ kind: 'pending', calendars: [calendar] });

    // The calendar answers with the path from the commitment to a block.
    const asked: string[] = [];
    // sha256, then "bitcoin block 1234" (1234 as a LEB128 varuint: d2 09).
    const answer = `0800${BITCOIN_TAG}${varbytes('d209')}`;
    const grown = await upgradeProof(f, async (cal, commitment) => {
      asked.push(`${cal} ${commitment}`);
      return hex.decode(answer);
    });
    expect(grown).toBe(1);
    expect(asked).toEqual([`${calendar} ${hex.encode(submission.commitment)}`]);
    const again = parseOts(serializeOts(f));
    expect(leaves(again.stamp).map((l) => l.attestation)).toEqual([{ kind: 'pending', uri: calendar }, { kind: 'bitcoin', height: 1234 }]);
  });

  it('keeps a branch pending when the calendar has nothing yet', async () => {
    const f = parseOts(buildOtsFile(await prepareOtsSubmission(new Uint8Array(32)), hex.decode(pendingAttestation())));
    expect(await upgradeProof(f, async () => null)).toBe(0);
  });
});
