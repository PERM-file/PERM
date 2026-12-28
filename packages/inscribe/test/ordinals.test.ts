import { schnorr, secp256k1 } from '@noble/curves/secp256k1.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex, hexToBytes } from '@noble/hashes/utils.js';
import { bech32m } from '@scure/base';
import { p2tr, p2wpkh, RawTx, Transaction } from '@scure/btc-signer';
import { describe, expect, it } from 'vitest';
import {
  buildReveal,
  buildRefund,
  CHAINS,
  checkAddress,
  formatCoins,
  inscriptionId,
  inscriptionScript,
  isTaproot,
  readInscription,
  MAX_INSCRIPTION_BYTES,
  planInscription,
  type Chain,
  type Utxo,
} from '../src/ordinals';

const enc = new TextEncoder();
const SECRET = new Uint8Array(32).fill(1);
const OTHER = new Uint8Array(32).fill(2);
const destinations = (chain: Chain) => ({
  taproot: p2tr(schnorr.getPublicKey(OTHER), undefined, CHAINS[chain].network).address!,
  segwit: p2wpkh(secp256k1.getPublicKey(OTHER, true), CHAINS[chain].network).address!,
});

/** BIP-340 tagged hash, written out here so the test does not lean on the library under test. */
function taggedHash(tag: string, ...parts: Uint8Array[]) {
  const t = sha256(enc.encode(tag));
  const all = new Uint8Array([...t, ...t, ...parts.flatMap((p) => [...p])]);
  return sha256(all);
}

function compactSize(n: number) {
  if (n < 0xfd) return [n];
  if (n <= 0xffff) return [0xfd, n & 0xff, n >> 8];
  return [0xfe, n & 0xff, (n >> 8) & 0xff, (n >> 16) & 0xff, n >>> 24];
}

/** Commit address derived by hand from BIP-341: P + H_TapTweak(P || leaf hash)·G. */
function expectedCommitAddress(chain: Chain, contentType: string, body: Uint8Array) {
  const p = schnorr.getPublicKey(SECRET);
  const script = inscriptionScript(p, contentType, body);
  const leaf = taggedHash('TapLeaf', Uint8Array.of(0xc0, ...compactSize(script.length)), script);
  const tweak = taggedHash('TapTweak', p, leaf);
  const P = secp256k1.Point.fromBytes(Uint8Array.of(0x02, ...p));
  const Q = P.add(secp256k1.Point.BASE.multiply(BigInt(`0x${bytesToHex(tweak)}`)));
  const xonly = Q.toBytes(true).subarray(1);
  return bech32m.encode(CHAINS[chain].network.bech32, [1, ...bech32m.toWords(xonly)]);
}

describe('inscription envelope', () => {
  it('writes the exact envelope ord reads', () => {
    const script = inscriptionScript(new Uint8Array(32).fill(0xab), 'text/plain', enc.encode('hi'));
    expect(bytesToHex(script)).toBe(
      `20${'ab'.repeat(32)}ac` + // <key> OP_CHECKSIG
        '0063' + // OP_FALSE OP_IF
        '036f7264' + // "ord"
        '0101' + // tag 1: content type
        '0a746578742f706c61696e' + // "text/plain"
        '00' + // body separator
        '026869' + // "hi"
        '68', // OP_ENDIF
    );
  });

  it('splits the body into pushes of at most 520 bytes', () => {
    const key = new Uint8Array(32);
    const head = 33 + 3 + 4 + 2 + 1 + 'x/y'.length + 1;
    const len = (n: number) => inscriptionScript(key, 'x/y', new Uint8Array(n)).length - head - 1;
    expect(len(0)).toBe(0);
    expect(len(75)).toBe(76); // direct push
    expect(len(76)).toBe(78); // OP_PUSHDATA1
    expect(len(256)).toBe(259); // OP_PUSHDATA2
    expect(len(520)).toBe(523);
    expect(len(521)).toBe(523 + 2); // a second, one-byte push
    expect(len(1040)).toBe(2 * 523);
  });
});

describe.each(['bitcoin', 'litecoin'] as const)('%s inscriptions', (chain) => {
  const info = CHAINS[chain];
  const { taproot, segwit } = destinations(chain);
  const body = enc.encode('hello');
  const plan = planInscription(chain, { contentType: 'text/plain;charset=utf-8', body, destination: taproot, feeRate: 3, secret: SECRET });

  it('pays a commit address that follows BIP-341', () => {
    expect(plan.address).toBe(expectedCommitAddress(chain, 'text/plain;charset=utf-8', body));
    expect(plan.address.startsWith(`${info.network.bech32}1p`)).toBe(true);
  });

  it('asks for exactly the reveal fee plus postage', () => {
    expect(plan.amount).toBe(plan.revealFee + info.postage);
    expect(plan.revealFee).toBe(BigInt(Math.ceil(plan.revealVsize * 3)));
  });

  // Reveal sizes measured by Bitcoin Core 32.1 and Litecoin Core 0.21.5.8 on
  // regtest (testmempoolaccept), for a taproot destination and a 24-character
  // content type. Content does not change the size; only its length does.
  it.each([
    [0, 137],
    [1, 138],
    [520, 269],
    [100_000, 25_283],
    [MAX_INSCRIPTION_BYTES, 98_201],
  ])('sizes a %i-byte reveal at %i vbytes, as the node does', (size, vsize) => {
    const p = planInscription(chain, {
      contentType: 'application/octet-stream',
      body: new Uint8Array(size),
      destination: taproot,
      feeRate: 1,
      secret: SECRET,
    });
    expect(p.revealVsize).toBe(vsize);
  });

  it('refuses files over the limit', () => {
    expect(() =>
      planInscription(chain, { contentType: 'x/y', body: new Uint8Array(MAX_INSCRIPTION_BYTES + 1), destination: taproot, feeRate: 1 }),
    ).toThrow(/too large/);
  });

  it('signs a reveal whose script-path signature verifies', () => {
    const utxo: Utxo = { txid: 'aa'.repeat(32), vout: 1, value: plan.amount };
    const reveal = buildReveal(plan, [utxo]);
    const tx = Transaction.fromRaw(hexToBytes(reveal.hex), { allowUnknownOutputs: true, allowUnknownInputs: true, disableScriptCheck: true });
    expect(tx.inputsLength).toBe(1);
    expect(tx.outputsLength).toBe(1);
    expect(tx.getOutput(0).amount).toBe(info.postage);
    expect(reveal.fee).toBe(plan.revealFee);
    expect(reveal.vsize).toBe(plan.revealVsize);
    expect(inscriptionId(reveal.txid)).toBe(`${reveal.txid}i0`);

    const raw = RawTx.decode(hexToBytes(reveal.hex));
    const [sig, script, control] = raw.witnesses![0]!;
    const pubkey = schnorr.getPublicKey(SECRET);
    expect(bytesToHex(script!)).toBe(bytesToHex(inscriptionScript(pubkey, 'text/plain;charset=utf-8', body)));
    expect(control!.length).toBe(33);
    expect(bytesToHex(control!.subarray(1))).toBe(bytesToHex(pubkey));

    const prevScript = p2tr(pubkey, { script: script! }, info.network, true).script;
    const sighash = tx.preimageWitnessV1(0, [prevScript], 0, [plan.amount], undefined, script!, 0xc0);
    expect(schnorr.verify(sig!, sighash, pubkey)).toBe(true);
  });

  it.each([0, 1, 75, 76, 255, 256, 520, 521, 5_000])('reads a %i-byte file back out of its reveal', (size) => {
    const file = Uint8Array.from({ length: size }, (_, i) => (i * 7 + 3) % 256);
    const p = planInscription(chain, { contentType: 'image/png', body: file, destination: taproot, feeRate: 1, secret: SECRET });
    const reveal = buildReveal(p, [{ txid: 'ee'.repeat(32), vout: 0, value: p.amount }]);
    const read = readInscription(reveal.hex);
    expect(read?.contentType).toBe('image/png');
    expect(bytesToHex(read!.body)).toBe(bytesToHex(file));
  });

  it('finds no inscription in a plain payment', () => {
    const refund = buildRefund(plan, [{ txid: 'dd'.repeat(32), vout: 0, value: plan.amount }], segwit, 2);
    expect(readInscription(refund.hex)).toBeNull();
  });

  it('refuses to reveal while underpaid', () => {
    expect(() => buildReveal(plan, [{ txid: 'aa'.repeat(32), vout: 0, value: plan.amount - 1n }])).toThrow(/underpaid/);
  });

  it('sweeps several payments and returns real change to the visitor', () => {
    const utxos: Utxo[] = [
      { txid: 'bb'.repeat(32), vout: 0, value: plan.amount },
      { txid: 'cc'.repeat(32), vout: 2, value: info.dust * 3n },
    ];
    const reveal = buildReveal(plan, utxos);
    const tx = Transaction.fromRaw(hexToBytes(reveal.hex), { allowUnknownOutputs: true, allowUnknownInputs: true, disableScriptCheck: true });
    expect(tx.inputsLength).toBe(2);
    expect(tx.outputsLength).toBe(2);
    const change = tx.getOutput(1).amount!;
    expect(tx.getOutput(0).amount).toBe(info.postage);
    expect(change + info.postage + reveal.fee).toBe(plan.amount + info.dust * 3n);
    expect(reveal.fee).toBe(BigInt(Math.ceil(reveal.vsize * plan.feeRate)));
  });

  it('can send a payment back instead, through the key path', () => {
    const refund = buildRefund(plan, [{ txid: 'dd'.repeat(32), vout: 0, value: plan.amount }], segwit, 2);
    const tx = Transaction.fromRaw(hexToBytes(refund.hex), { allowUnknownOutputs: true, allowUnknownInputs: true, disableScriptCheck: true });
    expect(tx.outputsLength).toBe(1);
    expect(tx.getOutput(0).amount).toBe(plan.amount - refund.fee);
    expect(RawTx.decode(hexToBytes(refund.hex)).witnesses![0]!.length).toBe(1);
  });

  it('checks addresses belong to this chain', () => {
    expect(() => checkAddress(chain, taproot)).not.toThrow();
    expect(() => checkAddress(chain, segwit)).not.toThrow();
    const other = destinations(chain === 'bitcoin' ? 'litecoin' : 'bitcoin').taproot;
    expect(() => checkAddress(chain, other)).toThrow(/not a/);
    expect(() => checkAddress(chain, 'hello')).toThrow(/not a/);
    expect(isTaproot(chain, taproot)).toBe(true);
    expect(isTaproot(chain, segwit)).toBe(false);
  });
});

describe('amounts', () => {
  it('formats whole coins from the smallest unit', () => {
    expect(formatCoins(0n)).toBe('0.00000000');
    expect(formatCoins(546n)).toBe('0.00000546');
    expect(formatCoins(123_456_789n)).toBe('1.23456789');
  });
});
