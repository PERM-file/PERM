import { readFileSync } from 'node:fs';
import { hex } from '@scure/base';
import { RawTx } from '@scure/btc-signer';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { envelopes, fileName, kindOf, NotFound, parseRef, readRef, refPath, txidOf, type Read } from '../src/read';

const fixture = (name: string) => new URL(`./fixtures/${name}`, import.meta.url);
const GENESIS_TXID = 'cf38affe98325fd5172caea88efba7934ddfcb86005c3d1405ff46526a547e79';
const genesisTx = hex.decode(readFileSync(fixture('genesis-litecoin.hex'), 'utf8').trim());
const genesisFile = new Uint8Array(readFileSync(fixture('PERM-genesis.txt')));

const enc = new TextEncoder();
const push = (b: Uint8Array | string) => {
  const d = typeof b === 'string' ? enc.encode(b) : b;
  if (d.length === 0) return [0x00];
  if (d.length <= 75) return [d.length, ...d];
  return [0x4c, d.length, ...d];
};
const envelope = (fields: (number[] | Uint8Array | string)[]) => [
  0x00, 0x63, ...push('ord'),
  ...fields.flatMap((f) => (Array.isArray(f) ? f : push(f))),
  0x68,
];
/** A transaction whose inputs spend these tapscripts. */
function txWith(scripts: number[][]): Uint8Array {
  return RawTx.encode({
    version: 2,
    segwitFlag: true,
    inputs: scripts.map((_, i) => ({ txid: new Uint8Array(32).fill(i + 1), index: 0, finalScriptSig: new Uint8Array(), sequence: 0xfffffffd })),
    outputs: [{ amount: 546n, script: Uint8Array.of(0x51, 0x20, ...new Uint8Array(32)) }],
    witnesses: scripts.map((s) => [new Uint8Array(64), Uint8Array.from([0x20, ...new Uint8Array(32), 0xac, ...s]), new Uint8Array(33).fill(0xc0)]),
    lockTime: 0,
  });
}

describe('finding the id in what was pasted', () => {
  const id = `${GENESIS_TXID}i0`;
  it.each([
    [id, { kind: 'inscription', txid: GENESIS_TXID, index: 0 }],
    [`  ${id.toUpperCase().replace('I0', 'i0')}  `, { kind: 'inscription', txid: GENESIS_TXID, index: 0 }],
    [`https://ordinalslite.com/inscription/${GENESIS_TXID}i3`, { kind: 'inscription', txid: GENESIS_TXID, index: 3 }],
    [`https://perm.cx/i/${id}`, { kind: 'inscription', txid: GENESIS_TXID, index: 0 }],
    [`https://litecoinspace.org/tx/${GENESIS_TXID}`, { kind: 'inscription', txid: GENESIS_TXID, index: 0 }],
    [GENESIS_TXID, { kind: 'inscription', txid: GENESIS_TXID, index: 0 }],
    ['https://arweave.net/bNbA3TEQVL60xlgCcqdz4ZPHFZ711cZ3hmkpGttDt_U', { kind: 'arweave', id: 'bNbA3TEQVL60xlgCcqdz4ZPHFZ711cZ3hmkpGttDt_U' }],
    ['bNbA3TEQVL60xlgCcqdz4ZPHFZ711cZ3hmkpGttDt_U', { kind: 'arweave', id: 'bNbA3TEQVL60xlgCcqdz4ZPHFZ711cZ3hmkpGttDt_U' }],
  ])('%s', (input, want) => expect(parseRef(input)).toEqual(want));

  it.each(['', 'hello', '#12345', 'a'.repeat(63), 'a'.repeat(44), 'x'.repeat(3000)])('nothing in %j', (input) =>
    expect(parseRef(input)).toBeNull(),
  );

  it('makes viewer paths', () => {
    expect(refPath({ kind: 'inscription', txid: GENESIS_TXID, index: 2 })).toBe(`/i/${GENESIS_TXID}i2`);
    expect(refPath({ kind: 'arweave', id: 'abc' })).toBe('/i/abc');
  });
});

describe('reading inscriptions from a raw transaction', () => {
  it('reads the genesis inscription byte for byte', () => {
    expect(txidOf(genesisTx)).toBe(GENESIS_TXID);
    const [first, ...rest] = envelopes(genesisTx);
    expect(rest).toEqual([]);
    expect(first!.contentType).toBe('text/plain;charset=utf-8');
    expect(hex.encode(first!.body)).toBe(hex.encode(genesisFile));
  });

  it('numbers several inscriptions across inputs in order', () => {
    const tx = txWith([
      envelope([[0x01, 0x01], 'text/plain', [0x00], 'first']),
      [...envelope([[0x01, 0x01], 'text/plain', [0x00], 'second']), ...envelope([[0x01, 0x01], 'image/png', [0x00], 'third'])],
    ]);
    expect(envelopes(tx).map((e) => [e.contentType, new TextDecoder().decode(e.body)])).toEqual([
      ['text/plain', 'first'],
      ['text/plain', 'second'],
      ['image/png', 'third'],
    ]);
  });

  it('reads tags written as OP_1 and friends, the encoding, and bodies in many pushes', () => {
    const tx = txWith([envelope([[0x51], 'text/html', [0x59], 'br', [0x00], 'a'.repeat(80), 'b'.repeat(80)])]);
    const [e] = envelopes(tx);
    expect(e!.contentType).toBe('text/html');
    expect(e!.contentEncoding).toBe('br');
    expect(e!.body.length).toBe(160);
  });

  it('reads a delegate id from its binary form', () => {
    const txid = hex.decode(GENESIS_TXID).reverse();
    const tx = txWith([envelope([[0x01, 0x0b], txid])]);
    expect(envelopes(tx)[0]!.delegate).toBe(`${GENESIS_TXID}i0`);
    const tx2 = txWith([envelope([[0x01, 0x0b], Uint8Array.from([...txid, 0x02])])]);
    expect(envelopes(tx2)[0]!.delegate).toBe(`${GENESIS_TXID}i2`);
  });

  it('ignores scripts without an envelope and envelopes that never end', () => {
    expect(envelopes(txWith([[0x51]]))).toEqual([]);
    expect(envelopes(txWith([[0x00, 0x63, ...push('ord'), 0x01, 0x01]]))).toEqual([]);
  });
});

describe('what kind of content', () => {
  const text = enc.encode('hello');
  it.each([
    ['text/plain;charset=utf-8', text, 'text'],
    ['', text, 'text'],
    ['application/json', enc.encode('{"a":1}'), 'json'],
    ['image/png', new Uint8Array(8), 'image'],
    ['image/svg+xml', text, 'svg'],
    ['text/html;charset=utf-8', text, 'html'],
    ['audio/mpeg', new Uint8Array(8), 'audio'],
    ['video/mp4', new Uint8Array(8), 'video'],
    ['application/pdf', new Uint8Array(8), 'pdf'],
    ['text/plain', Uint8Array.of(0xff, 0xfe, 0x00, 0x01), 'other'],
    ['application/octet-stream', text, 'other'],
    ['model/gltf-binary', new Uint8Array(8), 'other'],
  ])('%s', (type, bytes, want) => expect(kindOf(type, bytes)).toBe(want));

  it('names downloads after the id, with an extension for the type', () => {
    const read = (contentType: string, bytes = text) =>
      ({ ref: { kind: 'inscription', txid: GENESIS_TXID, index: 0 }, contentType, bytes }) as Read;
    expect(fileName(read('text/plain;charset=utf-8'))).toBe(`${GENESIS_TXID}i0.txt`);
    expect(fileName(read('image/jpeg'))).toBe(`${GENESIS_TXID}i0.jpg`);
    expect(fileName(read('application/x-unknown', new Uint8Array(4)))).toBe(`${GENESIS_TXID}i0.bin`);
  });
});

describe('reading while an explorer is behind', () => {
  afterEach(() => vi.unstubAllGlobals());
  const ref = { kind: 'inscription', txid: GENESIS_TXID, index: 0 } as const;
  const SECOND = 'api.blockcypher.com';
  const stand = (second: () => Response, first: (path: string) => Response = () => new Response('Transaction not found', { status: 404 })) => {
    const asked: string[] = [];
    vi.stubGlobal('fetch', async (url: string) => {
      const { host, pathname } = new URL(url);
      asked.push(host);
      return host === SECOND ? second() : host === 'litecoinspace.org' ? first(pathname) : new Response('Transaction not found', { status: 404 });
    });
    return asked;
  };
  const answer = (changes = {}) => Response.json({ hex: hex.encode(genesisTx), block_height: 3234414, confirmed: '2026-12-22T13:00:04Z', ...changes });

  it('finds the file at the second source, with its block', async () => {
    stand(() => answer());
    const read = await readRef(ref);
    expect(read.bytes).toEqual(genesisFile);
    expect(read).toMatchObject({ network: 'litecoin', proven: true, block: { height: 3234414, time: 1797944404 } });
    stand(() => answer({ block_height: -1, confirmed: undefined }));
    expect((await readRef(ref)).block).toBeUndefined();
  });

  it('leaves the second source alone when the first has it', async () => {
    const asked = stand(() => answer(), (path) => (path.endsWith('/hex') ? new Response(hex.encode(genesisTx)) : Response.json({ confirmed: true, block_height: 3234414, block_time: 1 })));
    expect((await readRef(ref)).block).toEqual({ height: 3234414, time: 1 });
    expect(asked).not.toContain(SECOND);
  });

  it('says what is not there, and what nobody could tell', async () => {
    stand(() => new Response('{}', { status: 404 }));
    await expect(readRef(ref)).rejects.toThrow(NotFound);
    for (const second of [() => new Response('{}', { status: 429 }), () => answer({ hex: undefined })]) {
      stand(second);
      await expect(readRef(ref)).rejects.toThrow('not every source answered');
    }
    stand(() => answer());
    await expect(readRef({ ...ref, txid: 'ab'.repeat(32) })).rejects.toThrow('does not match this id');
  });
});
