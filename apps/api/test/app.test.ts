import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { OTS_HEADER_MAGIC } from '@perm/core';
import { describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { FALLBACK, type ConditionsSnapshot } from '../src/oracles.js';

const snapshot: ConditionsSnapshot = {
  conditions: FALLBACK,
  sources: {
    bitcoin: 'live',
    litecoin: 'live',
    dogecoin: 'fallback',
    bsv: 'fallback',
    arweave: 'live',
    ethereum: 'live',
    usd: 'live',
  },
  fetchedAt: '2026-12-21T00:00:00.000Z',
};

const app = createApp({
  conditions: async () => snapshot,
  submit: async () => ({ calendar: 'https://calendar.test', timestamp: Uint8Array.of(0x00, 0x01) }),
});

const post = (path: string, body: unknown) =>
  app.request(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });

describe('API', () => {
  it('lists routes', async () => {
    const res = await app.request('/api/routes');
    expect(res.status).toBe(200);
    expect((await res.json()).routes).toHaveLength(7);
  });

  it('quotes every route with string amounts and a 10-minute lock', async () => {
    const res = await post('/api/quote', { sizeBytes: 50_000, mimeType: 'image/webp', tier: 'fast' });
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.tier).toBe('fast');
    expect(json.quotes).toHaveLength(7);
    expect(typeof json.quotes[0].network.value).toBe('string');
    expect(json.sources.dogecoin).toBe('fallback');
    const lock = Date.parse(json.lockedUntil) - Date.now();
    expect(lock).toBeGreaterThan(9 * 60_000);
  });

  it('rejects bad quote input', async () => {
    expect((await post('/api/quote', { sizeBytes: -1 })).status).toBe(400);
    expect((await post('/api/quote', { sizeBytes: 10, zeroBytes: 11 })).status).toBe(400);
  });

  it('returns a pending .ots proof for a fingerprint', async () => {
    const sha256 = 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad';
    const res = await post('/api/anchor', { sha256 });
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.status).toBe('pending');
    const ots = Buffer.from(json.ots, 'base64');
    expect(new Uint8Array(ots.subarray(0, OTS_HEADER_MAGIC.length))).toEqual(OTS_HEADER_MAGIC);
  });

  it('rejects a malformed fingerprint', async () => {
    expect((await post('/api/anchor', { sha256: 'abc' })).status).toBe(400);
  });
});

describe('static site', () => {
  const dir = mkdtempSync(join(tmpdir(), 'site-'));
  mkdirSync(join(dir, 'assets'));
  writeFileSync(join(dir, 'index.html'), '<!doctype html><title>studio</title>');
  writeFileSync(join(dir, 'assets', 'app-abc123.js'), 'console.log(1)');
  const site = createApp(
    { conditions: async () => snapshot, submit: async () => ({ calendar: 'x', timestamp: Uint8Array.of(0) }) },
    { staticDir: dir },
  );

  it('serves the studio at / and on deep links', async () => {
    for (const path of ['/', '/some/deep/link']) {
      const res = await site.request(path);
      expect(res.status).toBe(200);
      expect(res.headers.get('content-type')).toContain('text/html');
      expect(await res.text()).toContain('studio');
    }
  });

  it('caches fingerprinted assets for a year', async () => {
    const res = await site.request('/assets/app-abc123.js');
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toContain('immutable');
  });

  it('keeps the API working and unknown API paths as JSON 404s', async () => {
    expect((await site.request('/api/health')).status).toBe(200);
    const res = await site.request('/api/nope');
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: 'Not found' });
  });
});

describe('share previews', () => {
  const dir = mkdtempSync(join(tmpdir(), 'site-'));
  writeFileSync(join(dir, 'index.html'), '<meta property="og:image" content="__PERM_ORIGIN__/og-image.png">');
  const deps = { conditions: async () => snapshot, submit: async () => ({ calendar: 'x', timestamp: Uint8Array.of(0) }) };

  it('fills in the visitor-facing origin behind the proxy', async () => {
    const site = createApp(deps, { staticDir: dir, trustedProxies: 1 });
    const res = await site.request('http://internal:8080/', {
      headers: { host: 'perm.example', 'x-forwarded-proto': 'https' },
    });
    expect(await res.text()).toContain('content="https://perm.example/og-image.png"');
  });

  it('prefers PUBLIC_URL and never writes a forged Host into the page', async () => {
    const fixed = createApp(deps, { staticDir: dir, publicUrl: 'https://perm.example/' });
    expect(await (await fixed.request('/')).text()).toContain('"https://perm.example/og-image.png"');
    const open = createApp(deps, { staticDir: dir });
    const res = await open.request('/', { headers: { host: '"><script>x</script>' } });
    expect(await res.text()).not.toContain('<script>');
  });
});

describe('config', () => {
  it('keeps Arweave storage off unless switched on', async () => {
    expect(await (await app.request('/api/config')).json()).toEqual({
      arweaveStorage: false,
      arweaveFreeBytes: 107_520,
      inscriptions: false,
      pocket: false,
      swap: false,
    });
    const on = createApp(
      { conditions: async () => snapshot, submit: async () => ({ calendar: 'x', timestamp: Uint8Array.of(0) }) },
      { arweaveStorage: true },
    );
    expect((await (await on.request('/api/config')).json()).arweaveStorage).toBe(true);
  });

  it('keeps inscriptions off unless switched on, and lets the browser reach the chain APIs', async () => {
    const on = createApp(
      { conditions: async () => snapshot, submit: async () => ({ calendar: 'x', timestamp: Uint8Array.of(0) }) },
      { inscriptions: true },
    );
    expect(await (await on.request('/api/config')).json()).toMatchObject({ inscriptions: true, pocket: false });
    const csp = (await app.request('/api/health')).headers.get('content-security-policy') ?? '';
    expect(csp).toMatch(/connect-src [^;]*https:\/\/mempool\.space/);
    expect(csp).toMatch(/connect-src [^;]*https:\/\/litecoinspace\.org/);
  });
});

describe('hardening', () => {
  const deps = { conditions: async () => snapshot, submit: async () => ({ calendar: 'x', timestamp: Uint8Array.of(0) }) };
  const sha256 = 'a'.repeat(64);
  const anchor = (a: ReturnType<typeof createApp>, ip: string) =>
    a.request('/api/anchor', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-forwarded-for': ip },
      body: JSON.stringify({ sha256 }),
    });

  it('limits free proofs per visitor, with Retry-After', async () => {
    const limited = createApp(deps, { trustedProxies: 1, limits: { anchorPerIpMinute: { max: 2, windowMs: 60_000 } } });
    expect((await anchor(limited, '1.1.1.1')).status).toBe(200);
    expect((await anchor(limited, '1.1.1.1')).status).toBe(200);
    const blocked = await anchor(limited, '1.1.1.1');
    expect(blocked.status).toBe(429);
    expect(Number(blocked.headers.get('retry-after'))).toBeGreaterThan(0);
    expect((await blocked.json()).error).toContain('too many requests');
    // Another visitor is unaffected.
    expect((await anchor(limited, '2.2.2.2')).status).toBe(200);
  });

  it('counts the address the proxy added, not one the client forged', async () => {
    const limited = createApp(deps, { trustedProxies: 1, limits: { anchorPerIpMinute: { max: 1, windowMs: 60_000 } } });
    expect((await anchor(limited, 'forged-1, 3.3.3.3')).status).toBe(200);
    expect((await anchor(limited, 'forged-2, 3.3.3.3')).status).toBe(429);
  });

  it('caps free proofs across all visitors', async () => {
    const limited = createApp(deps, { trustedProxies: 1, limits: { anchorAllHour: { max: 1, windowMs: 3_600_000 } } });
    expect((await anchor(limited, '4.4.4.4')).status).toBe(200);
    expect((await anchor(limited, '5.5.5.5')).status).toBe(429);
  });

  it('limits quotes per visitor', async () => {
    const limited = createApp(deps, { limits: { quotePerIpMinute: { max: 1, windowMs: 60_000 } } });
    const quote = () => limited.request('/api/quote', { method: 'POST', body: JSON.stringify({ sizeBytes: 10 }) });
    expect((await quote()).status).toBe(200);
    expect((await quote()).status).toBe(429);
  });

  it('rejects oversized request bodies', async () => {
    const res = await post('/api/quote', { sizeBytes: 10, padding: 'x'.repeat(20_000) });
    expect(res.status).toBe(413);
  });

  it('sends no CORS headers, so other sites cannot call the API', async () => {
    const res = await app.request('/api/routes', { headers: { origin: 'https://evil.example' } });
    expect(res.headers.get('access-control-allow-origin')).toBeNull();
  });

  it('asks only known calendars whether a pending proof is complete', async () => {
    const asked: string[] = [];
    const a = createApp({
      conditions: async () => snapshot,
      submit: async () => ({ calendar: 'x', timestamp: Uint8Array.of(0) }),
      upgrade: async (calendar, commitment) => {
        asked.push(calendar);
        return commitment[0] === 0xaa ? Uint8Array.of(0x00, 0x05) : null;
      },
    });
    const ask = (body: unknown) =>
      a.request('/api/upgrade', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const known = 'https://alice.btc.calendar.opentimestamps.org';
    expect(await (await ask({ calendar: known, commitment: 'aa'.repeat(32) })).json()).toEqual({ status: 'complete', timestamp: 'AAU=' });
    expect(await (await ask({ calendar: known, commitment: 'bb'.repeat(32) })).json()).toEqual({ status: 'pending' });
    expect((await ask({ calendar: 'https://evil.example', commitment: 'aa' })).status).toBe(400);
    expect((await ask({ calendar: `${known}/x`, commitment: 'aa' })).status).toBe(400);
    expect((await ask({ calendar: known, commitment: 'not hex' })).status).toBe(400);
    expect(asked).toEqual([known, known]);
  });

  it('keeps viewer pages out of search results', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'perm-web-'));
    writeFileSync(join(dir, 'index.html'), '<!doctype html><title>studio</title>');
    const site = createApp({ conditions: async () => snapshot, submit: async () => ({ calendar: 'x', timestamp: Uint8Array.of(0) }) }, { staticDir: dir });
    expect((await site.request('/i/abc')).headers.get('x-robots-tag')).toBe('noindex, nofollow');
    expect((await site.request('/')).headers.get('x-robots-tag')).toBeNull();
  });

  it('answers a malformed address with 400, not an error', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'perm-web-'));
    writeFileSync(join(dir, 'index.html'), '<!doctype html><title>studio</title>');
    const site = createApp({ conditions: async () => snapshot, submit: async () => ({ calendar: 'x', timestamp: Uint8Array.of(0) }) }, { staticDir: dir });
    expect((await site.request('/i/%E0')).status).toBe(400);
    expect((await site.request('/%E0%A4')).status).toBe(400);
    expect((await site.request('/i/abc%20d')).status).toBe(200);
  });

  it('lets the viewer play media it has checked, from blob: URLs only', async () => {
    const csp = (await app.request('/api/health')).headers.get('content-security-policy') ?? '';
    expect(csp).toContain("media-src 'self' blob:");
  });

  it('sets browser security headers', async () => {
    const res = await app.request('/api/health');
    const csp = res.headers.get('content-security-policy') ?? '';
    expect(csp).toContain("default-src 'self'");
    expect(csp).toContain("frame-ancestors 'none'");
    expect(res.headers.get('x-frame-options')).toBe('DENY');
    expect(res.headers.get('x-content-type-options')).toBe('nosniff');
  });
});
