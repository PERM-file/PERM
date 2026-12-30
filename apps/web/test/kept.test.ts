import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { forgetFiles, rememberFile, savedFiles, type SavedFile } from '../src/files';
import { cameFrom, keptIn } from '../src/kept';

const GENESIS = 'cf38affe98325fd5172caea88efba7934ddfcb86005c3d1405ff46526a547e79';
const genesis = readFileSync(new URL('./fixtures/genesis-litecoin.hex', import.meta.url), 'utf8').trim();
const input = (txid: string, value: number) => ({ txid, vout: 0, prevout: { value } });

describe('finding what an address keeps', () => {
  it('follows the first coin of an output back to its input', () => {
    const tx = { vin: [input('a', 100), input('b', 100), input('c', 500)], vout: [{ value: 100 }, { value: 100 }, { value: 450 }] };
    expect(cameFrom(tx, 0)).toEqual({ txid: 'a', vout: 0 });
    expect(cameFrom(tx, 1)).toEqual({ txid: 'b', vout: 0 });
    expect(cameFrom(tx, 2)).toEqual({ txid: 'c', vout: 0 });
    expect(cameFrom({ vin: [{ txid: '0', vout: 0, prevout: null }], vout: [{ value: 5 }] }, 0)).toBeNull();
  });

  it('reads an inscription, also after it was moved', async () => {
    vi.stubGlobal('fetch', async (url: string) => {
      if (url.endsWith(`/tx/${GENESIS}/hex`)) return new Response(genesis);
      if (url.endsWith('/hex')) return new Response(moved);
      if (url.endsWith(`/tx/${'d'.repeat(64)}`)) return Response.json({ vin: [input(GENESIS, 10_000)], vout: [{ value: 10_000 }] });
      throw new Error(url);
    });
    // One input and one output, without any inscription.
    const moved = `0200000001${'11'.repeat(32)}0000000000ffffffff0110270000000000000151${'00'.repeat(4)}`;
    const here = await keptIn('litecoin', { txid: GENESIS, vout: 0, confirmed: true });
    expect(here).toMatchObject({ id: `${GENESIS}i0`, contentType: 'text/plain;charset=utf-8', packed: false });
    const there = await keptIn('litecoin', { txid: 'd'.repeat(64), vout: 0, confirmed: true });
    expect(there!.id).toBe(`${GENESIS}i0`);
    vi.unstubAllGlobals();
  });
});

describe('files saved from this browser', () => {
  const store = new Map<string, string>();
  beforeEach(() => {
    store.clear();
    vi.stubGlobal('localStorage', { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k) });
  });
  const file = (id: string): SavedFile => ({ id, network: 'litecoin', name: `${id}.txt`, contentType: 'text/plain', size: 3, sha256: 'x', at: '2026-12-30T12:00:00Z' });

  it('are listed once each, newest first, and can be forgotten', () => {
    rememberFile(file('a'));
    rememberFile(file('b'));
    rememberFile(file('a'));
    expect(savedFiles().map((f) => f.id)).toEqual(['a', 'b']);
    forgetFiles();
    expect(savedFiles()).toEqual([]);
  });

  it('survive a damaged list', () => {
    store.set('perm.files.v1', '[null, {"id": 4}]');
    expect(savedFiles()).toEqual([]);
    store.set('perm.files.v1', '{');
    expect(savedFiles()).toEqual([]);
  });
});
