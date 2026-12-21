import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { OTS_HEADER_MAGIC } from '@inscribe/core';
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
