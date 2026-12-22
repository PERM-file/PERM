import { describe, expect, it, vi } from 'vitest';
import {
  ARWEAVE_FREE_FILE_BYTES,
  OTS_HEADER_MAGIC,
  OTS_UPGRADE_CALENDARS,
  fetchUpgrade,
  isUpgradeCalendar,
  ROUTES,
  buildOtsFile,
  estimateRoute,
  ethereumCalldataGas,
  fingerprint,
  fromHex,
  ordinalsVbytes,
  prepareOtsSubmission,
  quoteAll,
  sha256Hex,
  toHex,
  type NetworkConditions,
} from '../src/index.js';

const conditions: NetworkConditions = {
  bitcoin: { economy: 2, normal: 5, fast: 10 },
  litecoin: { economy: 1, normal: 2, fast: 4 },
  dogecoin: { koinuPerKb: 1_000_000 },
  bsv: { satPerKb: 100 },
  arweave: { wincPerGiB: 2_000_000_000_000n },
  ethereum: { gasPriceWei: 1_000_000_000n },
  usd: { BTC: 100_000, LTC: 100, DOGE: 0.2, BSV: 50, AR: 10, ETH: 4_000 },
};

const kb100 = { sizeBytes: 100_000, mimeType: 'image/png' };

describe('bytes and fingerprints', () => {
  it('hashes the SHA-256 test vector for "abc"', async () => {
    expect(await sha256Hex(new TextEncoder().encode('abc'))).toBe(
      'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
    );
  });

  it('round-trips hex', () => {
    expect(toHex(fromHex('00ff10'))).toBe('00ff10');
    expect(() => fromHex('xyz')).toThrow();
  });

  it('fingerprints size, zero bytes and type', async () => {
    const fp = await fingerprint(Uint8Array.of(0, 1, 0, 2), { name: 'a.bin' });
    expect(fp).toMatchObject({ sizeBytes: 4, zeroBytes: 2, mimeType: 'application/octet-stream' });
    expect(fp.sha256).toHaveLength(64);
  });
});

describe('route estimators', () => {
  it('prices a 100 KB Bitcoin inscription near 25,000 vB', () => {
    const vb = ordinalsVbytes(100_000, 'image/png');
    expect(vb.total).toBeGreaterThan(25_000);
    expect(vb.total).toBeLessThan(26_000);
    const est = estimateRoute('bitcoin', kb100, conditions, 'normal');
    expect(est.network.value).toBe(BigInt(Math.ceil(vb.total * 5)));
    expect(est.postage?.value).toBe(546n);
    expect(estimateRoute('litecoin', kb100, conditions).postage?.value).toBe(10_000n);
    expect(est.fits).toBe(true);
  });

  // Reveal sizes measured by Bitcoin Core 32.1 on regtest (testmempoolaccept),
  // for a taproot destination: the quote must match what the network charges.
  it.each([
    [0, 137],
    [1, 138],
    [520, 269],
    [100_000, 25_283],
    [390_000, 98_201],
  ])('sizes a %i-byte reveal at %i vB, as the node does', (size, vsize) => {
    expect(ordinalsVbytes(size, 'application/octet-stream').reveal).toBe(vsize);
  });

  it('uses the tier fee rate', () => {
    const slow = estimateRoute('bitcoin', kb100, conditions, 'economy');
    const fast = estimateRoute('bitcoin', kb100, conditions, 'fast');
    expect(fast.network.value).toBe(slow.network.value * 5n);
  });

  it('rejects files over a route limit with a reason', () => {
    const big = { sizeBytes: 500_000, mimeType: 'video/mp4' };
    const est = estimateRoute('bitcoin', big, conditions);
    expect(est.fits).toBe(false);
    expect(est.reason).toMatch(/390,000/);
  });

  it('applies the EIP-7623 calldata floor', () => {
    // All non-zero: floor of 40 gas per byte beats 16.
    expect(ethereumCalldataGas(1_000)).toBe(21_000 + 40_000);
    // All zero: floor of 10 gas per byte beats 4.
    expect(ethereumCalldataGas(1_000, 1_000)).toBe(21_000 + 10_000);
  });

  it('prices Arweave linearly per byte', () => {
    const est = estimateRoute('arweave', { sizeBytes: 1 << 30, mimeType: 'x' }, conditions);
    expect(est.network.value).toBe(2_000_000_000_000n);
  });

  it('stores small files on Arweave for free', () => {
    const small = quoteAll({ sizeBytes: ARWEAVE_FREE_FILE_BYTES, mimeType: 'x' }, conditions).find((q) => q.route === 'arweave')!;
    expect(small.free).toBe(true);
    expect(small.totalUsd).toBe(0);
    const large = quoteAll({ sizeBytes: ARWEAVE_FREE_FILE_BYTES + 1, mimeType: 'x' }, conditions).find((q) => q.route === 'arweave')!;
    expect(large.free).toBeUndefined();
    expect(large.totalUsd).toBeGreaterThan(0);
  });

  it('makes fingerprint anchors free and size-unlimited', () => {
    const est = estimateRoute('anchor', { sizeBytes: 5e9, mimeType: 'x' }, conditions);
    expect(est.network.value).toBe(0n);
    expect(est.fits).toBe(true);
  });
});

describe('quotes', () => {
  it('adds nothing to the network price: PERM takes no fee', () => {
    for (const q of quoteAll(kb100, conditions)) {
      expect(q.totalUsd).toBe(q.networkUsd);
      expect(q).not.toHaveProperty('serviceFeeUsd');
    }
  });

  it('quotes every route, fitting routes first and cheapest first', () => {
    const quotes = quoteAll({ sizeBytes: 200_000, mimeType: 'image/png' }, conditions);
    expect(quotes).toHaveLength(Object.keys(ROUTES).length);
    expect(quotes.at(-1)?.route).toBe('ethereum'); // 200 KB is over Ethereum's limit
    expect(quotes.at(-1)?.fits).toBe(false);
    const fitting = quotes.filter((q) => q.fits);
    for (let i = 1; i < fitting.length; i++) {
      expect(fitting[i]!.totalUsd).toBeGreaterThanOrEqual(fitting[i - 1]!.totalUsd);
    }
    expect(fitting[0]?.route).toBe('anchor');
  });
});

describe('OpenTimestamps', () => {
  it('builds a detached proof with the right layout', async () => {
    const digest = fromHex('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
    const nonce = new Uint8Array(16).fill(7);
    const sub = await prepareOtsSubmission(digest, nonce);
    expect(sub.commitment).toHaveLength(32);

    const calendarResponse = Uint8Array.of(0xf0, 0x01, 0xaa, 0x08, 0x00);
    const ots = buildOtsFile(sub, calendarResponse);
    const m = OTS_HEADER_MAGIC.length;
    expect(ots.slice(0, m)).toEqual(OTS_HEADER_MAGIC);
    expect(ots[m]).toBe(0x01); // version
    expect(ots[m + 1]).toBe(0x08); // file hashed with SHA-256
    expect(ots.slice(m + 2, m + 34)).toEqual(digest);
    expect(ots[m + 34]).toBe(0xf0); // append nonce
    expect(ots[m + 35]).toBe(16);
    expect(ots[m + 52]).toBe(0x08); // then SHA-256
    expect(ots.slice(m + 53)).toEqual(calendarResponse);
  });

  it('rejects digests of the wrong length', async () => {
    await expect(prepareOtsSubmission(new Uint8Array(20))).rejects.toThrow();
  });
});

describe('fetchUpgrade', () => {
  const known = OTS_UPGRADE_CALENDARS[0];
  const reply = (status: number, body = new Uint8Array([0, 5])) => vi.fn(async () => new Response(status === 200 ? body : null, { status }));

  it('asks a known calendar for the commitment', async () => {
    const f = reply(200);
    expect(await fetchUpgrade(known, new Uint8Array([0xab, 0xcd]), f)).toEqual(new Uint8Array([0, 5]));
    expect(f).toHaveBeenCalledWith(`${known}/timestamp/abcd`, expect.anything());
  });

  it('reports pending as null', async () => {
    expect(await fetchUpgrade(known, new Uint8Array([1]), reply(404))).toBeNull();
  });

  it('refuses any other host, and bad commitments, without a request', async () => {
    const f = reply(200);
    expect(isUpgradeCalendar('https://evil.example')).toBe(false);
    expect(isUpgradeCalendar(`${known}/x`)).toBe(false);
    await expect(fetchUpgrade('https://evil.example', new Uint8Array([1]), f)).rejects.toThrow();
    await expect(fetchUpgrade(known, new Uint8Array(), f)).rejects.toThrow();
    await expect(fetchUpgrade(known, new Uint8Array(65), f)).rejects.toThrow();
    expect(f).not.toHaveBeenCalled();
  });

  it('refuses oversized answers', async () => {
    await expect(fetchUpgrade(known, new Uint8Array([1]), reply(200, new Uint8Array(70_000)))).rejects.toThrow();
  });
});
