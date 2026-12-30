import {
  ARWEAVE_FREE_BYTES,
  QUOTE_LOCK_MS,
  ROUTES,
  buildOtsFile,
  fetchUpgrade,
  isUpgradeCalendar,
  fromHex,
  prepareOtsSubmission,
  quoteAll,
  submitToCalendar,
  type Amount,
  type Tier,
} from '@perm/core';
import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { secureHeaders } from 'hono/secure-headers';
import { LIMITS, RateLimiter, rateLimit, type Limit } from './limits.js';
import { getConditions, type ConditionsSnapshot } from './oracles.js';
import { staticSite } from './static.js';
import { ADDRESS, NetworkError, TXID, type Litecoin } from './litecoin.js';
import { swapRoutes, type SwapOptions } from './swap.js';

type Deps = {
  conditions: () => Promise<ConditionsSnapshot>;
  submit: typeof submitToCalendar;
  /** Defaults to asking the calendar; tests pass a stand-in. */
  upgrade?: typeof fetchUpgrade;
};

const TIERS: Tier[] = ['economy', 'normal', 'fast'];

/** bigint is not JSON: amounts go out as decimal strings in base units. */
const amountJson = (a: Amount) => ({ value: a.value.toString(), decimals: a.decimals, symbol: a.symbol });

function toBase64(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString('base64');
}

const defaultDeps: Deps = { conditions: getConditions, submit: submitToCalendar, upgrade: fetchUpgrade };

export interface AppOptions {
  /** Folder of the built web app; when set, it is served on every non-API path. */
  staticDir?: string;
  /** Public origin for share previews, such as https://perm.example. Defaults to the request's own. */
  publicUrl?: string;
  /** Proxies in front of the app that append to X-Forwarded-For (1 on Railway). */
  trustedProxies?: number;
  /**
   * Offer free Arweave storage for small files (uploaded from the browser to the
   * Turbo bundler). Off unless switched on: see "Before launch" in the README.
   */
  arweaveStorage?: boolean;
  /**
   * Offer Bitcoin and Litecoin inscriptions, built and signed in the browser
   * and paid from the visitor's own wallet. Off unless switched on.
   */
  inscriptions?: boolean;
  /** Answers for the browser when the explorer it asks is behind. */
  litecoin?: Litecoin;
  /** Let visitors fill a Litecoin pocket in their browser and pay inscriptions from it. Off unless switched on. */
  pocket?: boolean;
  /** Fill the pocket with SOL through a swap service. Only together with the pocket. */
  swap?: Pick<SwapOptions, 'service' | 'solana'>;
  /** Override the production rate limits (tests). */
  limits?: Partial<Record<keyof typeof LIMITS, Limit>>;
}

/**
 * The browser may load code, styles, images and API calls from PERM's own
 * origin only. WebAssembly is allowed for the in-browser SHA-256.
 */
const CSP = {
  defaultSrc: ["'self'"],
  scriptSrc: ["'self'", "'wasm-unsafe-eval'"],
  styleSrc: ["'self'"],
  imgSrc: ["'self'", 'data:', 'blob:'],
  // Turbo: uploads go from the browser straight to the bundler; the gateways
  // serve the stored copy back for the integrity check, from a per-item
  // sandbox subdomain they redirect to. Read-only: nothing there runs here.
  connectSrc: [
    "'self'",
    'https://upload.ardrive.io',
    'https://turbo-gateway.com',
    'https://*.turbo-gateway.com',
    'https://arweave.net',
    'https://*.arweave.net',
    // Inscriptions: fee rates, payment checks and broadcast, from the browser.
    'https://mempool.space',
    'https://litecoinspace.org',
    // The viewer's second source for Litecoin.
    'https://api.blockcypher.com',
  ],
  // The viewer plays audio and video it has read and checked, from blob: URLs.
  mediaSrc: ["'self'", 'blob:'],
  fontSrc: ["'self'"],
  objectSrc: ["'none'"],
  baseUri: ["'none'"],
  formAction: ["'self'"],
  frameAncestors: ["'none'"],
};

/**
 * The whole service: the JSON API under /api and, when a web build folder is
 * given, the studio on every other path.
 */
export function createApp(deps: Deps = defaultDeps, opts: AppOptions = {}) {
  const limits = { ...LIMITS, ...opts.limits };
  const proxies = opts.trustedProxies ?? 0;
  const pocket = opts.inscriptions === true && opts.pocket === true;
  const swap = pocket ? opts.swap : undefined;
  const app = new Hono();
  // No CORS headers: only PERM's own pages, served from this origin, may call the API.
  const small = bodyLimit({ maxSize: 16 * 1024, onError: (c) => c.json({ error: 'request body too large' }, 413) });
  // A whole inscription, as hex. Nothing else may be larger than a few lines.
  const large = bodyLimit({ maxSize: 900_000, onError: (c) => c.json({ error: 'request body too large' }, 413) });
  app.use('*', (c, next) => (c.req.path.endsWith('/ltc/tx') ? large : small)(c, next));
  app.use(
    '/quote',
    rateLimit([{ limiter: new RateLimiter(limits.quotePerIpMinute), scope: 'ip' }], proxies),
  );
  app.use(
    '/anchor',
    rateLimit(
      [
        { limiter: new RateLimiter(limits.anchorPerIpMinute), scope: 'ip' },
        { limiter: new RateLimiter(limits.anchorPerIpDay), scope: 'ip' },
        { limiter: new RateLimiter(limits.anchorAllHour), scope: 'global' },
      ],
      proxies,
    ),
  );

  app.use('/upgrade', rateLimit([{ limiter: new RateLimiter(limits.upgradePerIpMinute), scope: 'ip' }], proxies));

  app.get('/health', (c) => c.json({ ok: true }));

  app.get('/routes', (c) => c.json({ routes: Object.values(ROUTES) }));

  /** What this deployment offers, so the page only shows working buttons. */
  app.get('/config', (c) =>
    c.json({
      arweaveStorage: opts.arweaveStorage === true,
      arweaveFreeBytes: ARWEAVE_FREE_BYTES,
      inscriptions: opts.inscriptions === true,
      pocket,
      swap: !!swap,
    }),
  );

  /**
   * POST /api/quote
   * Body: { sizeBytes, mimeType, zeroBytes?, tier? }
   * Only facts about the file are sent, never the file.
   */
  app.post('/quote', async (c) => {
    const body = await c.req.json().catch(() => null);
    const sizeBytes = Number(body?.sizeBytes);
    if (!Number.isSafeInteger(sizeBytes) || sizeBytes <= 0) {
      return c.json({ error: 'sizeBytes must be a positive integer' }, 400);
    }
    const zeroBytes = body?.zeroBytes === undefined ? undefined : Number(body.zeroBytes);
    if (zeroBytes !== undefined && (!Number.isSafeInteger(zeroBytes) || zeroBytes < 0 || zeroBytes > sizeBytes)) {
      return c.json({ error: 'zeroBytes must be an integer between 0 and sizeBytes' }, 400);
    }
    const tier: Tier = TIERS.includes(body?.tier) ? body.tier : 'normal';
    const mimeType = typeof body?.mimeType === 'string' && body.mimeType ? body.mimeType.slice(0, 255) : 'application/octet-stream';

    const snapshot = await deps.conditions();
    const quotes = quoteAll({ sizeBytes, zeroBytes, mimeType }, snapshot.conditions, { tier });

    return c.json({
      tier,
      quotes: quotes.map((q) => ({
        ...q,
        network: amountJson(q.network),
        postage: q.postage ? amountJson(q.postage) : undefined,
      })),
      sources: snapshot.sources,
      fetchedAt: snapshot.fetchedAt,
      lockedUntil: new Date(Date.now() + QUOTE_LOCK_MS).toISOString(),
    });
  });

  /**
   * POST /api/anchor
   * Body: { sha256: <64 hex chars> }
   * Returns a pending OpenTimestamps proof (.ots, base64) for the fingerprint.
   */
  app.post('/anchor', async (c) => {
    const body = await c.req.json().catch(() => null);
    const hex = typeof body?.sha256 === 'string' ? body.sha256 : '';
    if (!/^[0-9a-fA-F]{64}$/.test(hex)) {
      return c.json({ error: 'sha256 must be 64 hex characters' }, 400);
    }
    try {
      const submission = await prepareOtsSubmission(fromHex(hex));
      const { calendar, timestamp } = await deps.submit(submission.commitment);
      return c.json({
        sha256: hex.toLowerCase(),
        calendar,
        status: 'pending',
        ots: toBase64(buildOtsFile(submission, timestamp)),
        submittedAt: new Date().toISOString(),
      });
    } catch (err) {
      return c.json({ error: (err as Error).message }, 502);
    }
  });

  /**
   * POST /api/upgrade
   * Body: { calendar, commitment: <hex> }
   * Asks a known OpenTimestamps calendar whether a pending proof has reached
   * Bitcoin. The calendars send no CORS headers, so the browser cannot ask them
   * itself. Only calendars on the allowlist are contacted.
   */
  app.post('/upgrade', async (c) => {
    const body = await c.req.json().catch(() => null);
    const calendar = typeof body?.calendar === 'string' ? body.calendar : '';
    const commitment = typeof body?.commitment === 'string' ? body.commitment : '';
    if (!isUpgradeCalendar(calendar)) return c.json({ error: 'unknown calendar' }, 400);
    if (!/^(?:[0-9a-fA-F]{2}){1,64}$/.test(commitment)) return c.json({ error: 'commitment must be hex' }, 400);
    try {
      const timestamp = await (deps.upgrade ?? fetchUpgrade)(calendar, fromHex(commitment));
      return c.json(timestamp ? { status: 'complete', timestamp: toBase64(timestamp) } : { status: 'pending' });
    } catch (err) {
      return c.json({ error: (err as Error).message }, 502);
    }
  });

  if (opts.inscriptions && opts.litecoin) app.route('/ltc', litecoinRoutes(opts.litecoin, limits, proxies));
  if (swap) app.route('/swap', swapRoutes({ ...swap, trustedProxies: proxies }));

  app.notFound((c) => c.json({ error: 'Not found' }, 404));

  const root = new Hono();
  root.use(
    '*',
    secureHeaders({
      contentSecurityPolicy: CSP,
      xFrameOptions: 'DENY',
      referrerPolicy: 'no-referrer',
      permissionsPolicy: { camera: [], microphone: [], geolocation: [], payment: [] },
    }),
  );
  root.route('/api', app);
  if (opts.staticDir) root.get('*', staticSite(opts.staticDir, { publicUrl: opts.publicUrl, trustedProxies: proxies }));
  return root;
}

/**
 * Litecoin for a browser whose own explorer is behind. It asks here first
 * which way to go, and only comes back with questions when it has to.
 */
function litecoinRoutes(net: Litecoin, limits: Record<'ltcPerIpMinute' | 'ltcSendPerIpHour', Limit>, proxies: number) {
  const app = new Hono();
  app.onError((err, c) => {
    if (err instanceof NetworkError) return c.json({ error: err.message }, err.status === 404 ? 404 : err.status === 400 ? 400 : 502);
    console.error('ltc:', (err as Error).name);
    return c.json({ error: 'the litecoin network does not answer. please try again.' }, 502);
  });
  app.use('*', rateLimit([{ limiter: new RateLimiter(limits.ltcPerIpMinute), scope: 'ip' }], proxies));
  app.get('/behind', async (c) => c.json({ behind: await net.behind() }));
  app.get('/fee', async (c) => c.json({ feeRate: (await net.conditions()).feeRate }));
  // In the body, so that no address ends up in a log.
  app.post('/payments', async (c) => {
    const { address } = (await c.req.json().catch(() => null)) ?? {};
    if (typeof address !== 'string' || !ADDRESS.test(address)) return c.json({ error: 'this is not an address' }, 400);
    return c.json(await net.payments(address));
  });
  app.post('/received', async (c) => {
    const { address } = (await c.req.json().catch(() => null)) ?? {};
    if (typeof address !== 'string' || !ADDRESS.test(address)) return c.json({ error: 'this is not an address' }, 400);
    return c.json(await net.received(address));
  });
  app.post('/known', async (c) => {
    const { txid } = (await c.req.json().catch(() => null)) ?? {};
    if (typeof txid !== 'string' || !TXID.test(txid)) return c.json({ error: 'this is not a transaction' }, 400);
    return c.json({ known: (await net.confirmed(txid)) !== null });
  });
  app.post('/hex', async (c) => {
    const { txid } = (await c.req.json().catch(() => null)) ?? {};
    if (typeof txid !== 'string' || !TXID.test(txid)) return c.json({ error: 'this is not a transaction' }, 400);
    return c.json({ hex: await net.txHex(txid) });
  });
  app.post('/tx', rateLimit([{ limiter: new RateLimiter(limits.ltcSendPerIpHour), scope: 'ip' }], proxies), async (c) => {
    const txHex = await c.req.text();
    if (!/^(?:[0-9a-f]{2})+$/.test(txHex)) return c.json({ error: 'this is not a transaction' }, 400);
    return c.json({ txid: await net.broadcast(txHex) });
  });
  return app;
}
