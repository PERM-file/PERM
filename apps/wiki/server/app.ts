import { Hono, type Context } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { compress } from 'hono/compress';
import { clientIp, RateLimiter, rateLimit, tooMany, type Limit } from '../../api/src/limits';
import topicsFile from '../edition/topics.json';
import { staticSite } from '../../api/src/static';
import { swapRoutes, type SwapOptions } from '../../api/src/swap';
import { MAX_ARTICLES, MAX_PIECES } from '../shared/pages';
import { troubleOf } from '../shared/trouble';
import { ClaimError, NoRoom, type Ledger } from './ledger';
import { latest } from './latest';
import { ADDRESS, NetworkError, TXID, type Litecoin } from './litecoin';
import { Busy, type Wiki } from './wiki';

export interface Options {
  wiki: Wiki;
  ledger: Ledger;
  network: Litecoin;
  edition: { edition: string; articles: number; bytes: number };
  staticDir?: string;
  trustedProxies?: number;
  /** Off: everything can be read and chosen, nothing can be paid. */
  payments?: boolean;
  /** Where inscriptions go that a sponsor does not want to keep. Without it, that is not offered. */
  sponsor?: string;
  /** Fill the pocket with SOL through a swap service. Only together with payments. */
  swap?: Pick<SwapOptions, 'service' | 'solana'>;
  /** Whether search engines may list the site. */
  indexed?: boolean;
}

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

const topics = topicsFile.map((t) => ({ name: t.name, pages: t.articles.map((a) => a.page) }));

const SECURITY = {
  'Content-Security-Policy': [
    "default-src 'none'",
    "script-src 'self'",
    // Articles keep a few inline styles, such as text-align.
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "font-src 'self'",
    "connect-src 'self'",
    "manifest-src 'self'",
    "base-uri 'none'",
    "form-action 'none'",
    "frame-ancestors 'none'",
  ].join('; '),
  'Referrer-Policy': 'no-referrer',
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Strict-Transport-Security': 'max-age=31536000',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
};

export function createApp(opts: Options): Hono {
  const { wiki, ledger, network } = opts;
  const trusted = opts.trustedProxies ?? 0;
  const app = new Hono();
  const limit = (perVisitor: Limit, all?: Limit) =>
    rateLimit(
      [
        { limiter: new RateLimiter(perVisitor), scope: 'ip' },
        ...(all ? [{ limiter: new RateLimiter(all), scope: 'global' as const }] : []),
      ],
      trusted,
    );

  // One request can name many articles, so these count articles, not requests.
  const measured = new RateLimiter({ max: 2_000, windowMs: 10 * MINUTE });
  // Only reservations that nobody pays for: an article that becomes permanent is taken off again.
  const reserved = new RateLimiter({ max: 250, windowMs: HOUR });
  const spend = (c: Context, limiter: RateLimiter, articles: number) => {
    if (!articles) return;
    const verdict = limiter.take(clientIp(c, trusted), articles);
    if (!verdict.ok) throw new TooMany(verdict.retryAfterSeconds);
  };

  /**
   * One line for the project's log whenever an order can't go on. The code is
   * the one the visitor sees. It holds no address, no name and no visitor.
   */
  const quiet = new Map<string, { until: number; skipped: number }>();
  const report = (c: Context, message: string, status: number) => {
    // Only the kind of request: what follows can be an address.
    const step = c.req.path.split('/').slice(1, c.req.path.startsWith('/api/ltc/') ? 4 : 3).join('/');
    // Sent twice, which is how a page makes sure after it was closed.
    if (/already/i.test(message)) return;
    const { code } = troubleOf(message, status);
    const key = `${step} ${code}`;
    const last = quiet.get(key);
    if (last && Date.now() < last.until) return void last.skipped++;
    quiet.set(key, { until: Date.now() + MINUTE, skipped: 0 });
    console.warn(JSON.stringify({ trouble: code, step, answer: message.slice(0, 200), ...(last?.skipped ? { alsoSince: last.skipped } : {}) }));
  };

  app.onError((err, c) => {
    // A transaction the network does not know yet is no trouble.
    if (err instanceof NetworkError && err.status !== 404) report(c, err.message, err.status === 400 ? 400 : 502);
    if (err instanceof NoRoom) report(c, err.message, 503);
    if (err instanceof TooMany) {
      c.header('Retry-After', String(err.seconds));
      return c.json({ error: err.message }, 429);
    }
    if (err instanceof Busy || err instanceof NoRoom) return c.json({ error: err.message }, 503);
    if (err instanceof ClaimError) return c.json({ error: err.message }, 422);
    if (err instanceof NetworkError) return c.json({ error: err.message }, err.status === 404 ? 404 : err.status === 400 ? 400 : 502);
    if (err instanceof BadRequest) return c.json({ error: err.message }, 400);
    console.error(err);
    return c.json({ error: 'this could not be loaded. please try again.' }, 502);
  });

  app.get('/api/health', (c) => c.json({ ok: true }));

  app.use('*', async (c, next) => {
    await next();
    for (const [name, value] of Object.entries(SECURITY)) if (!c.res.headers.has(name)) c.header(name, value);
    if (!opts.indexed) c.header('X-Robots-Tag', 'noindex, nofollow');
  });
  app.get('/robots.txt', (c) => c.text(`User-agent: *\n${opts.indexed ? 'Disallow: /api/' : 'Disallow: /'}\n`));
  app.use('*', async (c, next) => (c.req.path.startsWith('/image/') ? next() : compress()(c, next)));

  // --- Reading --------------------------------------------------------------------

  app.get('/api/state', limit({ max: 120, windowMs: MINUTE }), async (c) => {
    const conditions = await network.conditions().catch(() => null);
    return c.json({
      ...opts.edition,
      payments: opts.payments === true,
      sponsor: opts.sponsor ?? null,
      swap: opts.payments === true && !!opts.swap,
      listed: opts.indexed === true,
      feeRate: conditions?.feeRate ?? 1,
      usd: conditions?.usd ?? null,
      permanent: ledger.permanent(),
    });
  });

  app.get('/api/search', limit({ max: 240, windowMs: MINUTE }), async (c) => c.json(await wiki.search(c.req.query('q') ?? '')));

  app.get('/api/random', limit({ max: 60, windowMs: MINUTE }), async (c) => c.json({ page: await wiki.random() }));

  const reading = limit({ max: 180, windowMs: MINUTE });
  app.get('/api/page/*', reading, async (c) => {
    const name = rest(c, '/api/page/');
    const status = async (page: string) => ({
      permanent: ledger.isPermanent(page),
      manifest: ledger.isPermanent(page) ? ledger.manifest(page) : null,
      claims: ledger.claimsOf(page),
    });
    // A permanent article comes from its stored bytes, whatever happens to the package.
    if (ledger.isPermanent(name)) return c.json({ page: name, title: wiki.frozenText(name)!.title, ...(await status(name)) });
    const page = await wiki.read(name);
    if (!page) return c.json({ error: 'there is no article with this name.' }, 404);
    return c.json({ ...page.text, paths: page.imagePaths, ...(await status(page.text.page)) });
  });

  app.get('/api/facts/*', reading, async (c) => {
    const facts = await wiki.facts(rest(c, '/api/facts/'));
    if (!facts) return c.json({ error: 'there is no article with this name.' }, 404);
    c.header('Cache-Control', 'private, max-age=3600');
    return c.json(facts);
  });

  app.get('/api/file/*', limit({ max: 360, windowMs: MINUTE }), async (c) => {
    spend(c, measured, 1);
    const file = await wiki.file(rest(c, '/api/file/'));
    if (!file) return c.json({ error: 'there is no article with this name.' }, 404);
    return c.body(new Uint8Array(file), 200, { 'Content-Type': 'application/octet-stream' });
  });

  app.get('/image/*', limit({ max: 3_000, windowMs: MINUTE }), async (c) => {
    const image = await wiki.image(rest(c, '/image/'));
    if (!image) return c.text('Not found', 404);
    return c.body(new Uint8Array(image.body), 200, {
      'Content-Type': image.mime,
      'Cache-Control': 'private, max-age=604800, immutable',
      // Vector images can hold scripts: never run them.
      'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; sandbox",
    });
  });

  app.get('/api/latest', limit({ max: 60, windowMs: MINUTE }), (c) => c.json(latest(ledger.settled(), topics)));

  /** Everything one wallet made permanent. The chain shows the same to anyone who knows the address. */
  app.post('/api/wallet', limit({ max: 60, windowMs: MINUTE }), small, async (c) => {
    const { address } = (await c.req.json().catch(() => ({}))) as { address?: unknown };
    if (typeof address !== 'string' || !ADDRESS.test(address)) throw new BadRequest('this is not an address');
    return c.json(ledger.wallet(/^ltc1/i.test(address) ? address.toLowerCase() : address));
  });

  const mapping = limit({ max: 120, windowMs: MINUTE });
  app.get('/api/map', mapping, (c) => c.json(wiki.map()));
  app.get('/api/map/:square{\\d{1,4}}', mapping, (c) => {
    const area = wiki.mapArea(Number(c.req.param('square')));
    return area ? c.json(area) : c.json({ error: 'not found' }, 404);
  });
  app.get('/api/map/:square{\\d{1,4}}/:part{\\d{1,4}}', reading, async (c) => {
    const list = await wiki.mapArticles(Number(c.req.param('square')), Number(c.req.param('part')));
    return list ? c.json(list) : c.json({ error: 'not found' }, 404);
  });

  if (opts.payments && opts.swap) {
    app.use('/api/swap/*', small);
    app.route('/api/swap', swapRoutes({ ...opts.swap, trustedProxies: trusted }));
  }

  // --- Making permanent -------------------------------------------------------------

  /** Size and state of articles somebody chose. */
  app.post('/api/quote', limit({ max: 240, windowMs: MINUTE }), small, async (c) => {
    const { pages, token } = await order(c);
    spend(c, measured, pages.length);
    return c.json(
      await Promise.all(
        pages.map(async (page) => {
          const m = await wiki.manifest(page);
          if (!m) return { page, missing: true };
          return { page, size: m.size, pieces: m.pieces.length, permanent: ledger.isPermanent(page), held: ledger.isHeld(page, token) };
        }),
      ),
    );
  });

  const paying = async (c: Context, next: () => Promise<void>) =>
    opts.payments ? next() : c.json({ error: 'payments are not open yet. nothing was paid.' }, 403);

  app.post('/api/hold', paying, limit({ max: 240, windowMs: HOUR }, { max: 5_000, windowMs: HOUR }), small, async (c) => {
    const { pages, token } = await order(c);
    // Named, so that a large order can go on without them.
    const taken = () => {
      const permanent = pages.filter((page) => ledger.isPermanent(page));
      const held = pages.filter((page) => !permanent.includes(page) && ledger.isHeld(page, token));
      return c.json({ error: 'somebody else is making one of these articles permanent right now.', permanent, held }, 409);
    };
    if (pages.some((page) => ledger.isPermanent(page) || ledger.isHeld(page, token))) return taken();
    spend(c, reserved, pages.filter((page) => !ledger.holdsAlready(page, token)).length);
    const files = await Promise.all(pages.map((page) => wiki.file(page)));
    if (files.some((f) => !f)) throw new BadRequest('one of these articles does not exist');
    const all = await Promise.all(pages.map((page) => wiki.manifest(page)));
    if (all.reduce((n, m) => n + m!.pieces.length, 0) > MAX_PIECES) throw new BadRequest(`at most ${MAX_PIECES} pieces at once`);
    const hold = ledger.hold(pages, token);
    // Somebody was faster while the files were put together.
    if (!hold) return taken();
    try {
      ledger.freezeAll(pages.map((page, i) => ({ page, file: files[i]! })));
    } catch (err) {
      ledger.release(hold.token);
      throw err;
    }
    const articles = pages.map((page) => ({ page, ...ledger.manifest(page)! }));
    return c.json({ ...hold, articles });
  });

  app.post('/api/release', paying, small, async (c) => {
    const { token } = (await c.req.json().catch(() => ({}))) as { token?: unknown };
    if (typeof token === 'string') ledger.release(token);
    return c.json({ ok: true });
  });

  app.post('/api/claims', paying, limit({ max: 240, windowMs: MINUTE }), small, async (c) => {
    const { txid } = (await c.req.json().catch(() => ({}))) as { txid?: unknown };
    if (typeof txid !== 'string' || !TXID.test(txid)) throw new BadRequest('this is not a transaction id');
    const asked = Date.now();
    const claim = await ledger.claim(txid, (page) => wiki.file(page));
    // The piece that completes an article, and only the first time it is sent.
    if (Date.parse(claim.at) >= asked && ledger.isPermanent(claim.page)) reserved.giveBack(clientIp(c, trusted));
    return c.json(claim);
  });

  // --- The Litecoin network ------------------------------------------------------------

  const chain = limit({ max: 360, windowMs: MINUTE }, { max: 3_000, windowMs: MINUTE });
  app.get('/api/ltc/conditions', chain, async (c) => c.json(await network.conditions()));
  app.get('/api/ltc/payments/:address', chain, async (c) => {
    const address = c.req.param('address');
    if (!ADDRESS.test(address)) throw new BadRequest('this is not an address');
    return c.json(await network.payments(address));
  });
  // One question here can be several to the explorer.
  app.get('/api/ltc/received/:address', limit({ max: 20, windowMs: MINUTE }, { max: 300, windowMs: MINUTE }), async (c) => {
    const address = c.req.param('address');
    if (!ADDRESS.test(address)) throw new BadRequest('this is not an address');
    return c.json(await network.received(address));
  });
  app.get('/api/ltc/tx/:txid', chain, async (c) => {
    if (!TXID.test(c.req.param('txid'))) throw new BadRequest('this is not a transaction id');
    return c.text(await network.txHex(c.req.param('txid')));
  });
  app.get('/api/ltc/status/:txid', chain, async (c) => {
    if (!TXID.test(c.req.param('txid'))) throw new BadRequest('this is not a transaction id');
    return c.json({ confirmed: await network.confirmed(c.req.param('txid')) });
  });
  app.post('/api/ltc/tx', paying, chain, bodyLimit({ maxSize: 900_000 }), async (c) => {
    const txHex = await c.req.text();
    if (!/^([0-9a-f]{2})+$/.test(txHex)) throw new BadRequest('this is not a transaction');
    return c.json({ txid: await network.broadcast(txHex) });
  });

  app.all('/api/*', (c) => c.json({ error: 'not found' }, 404));
  if (opts.staticDir) app.get('*', staticSite(opts.staticDir, { trustedProxies: trusted }));
  return app;
}

class BadRequest extends Error {}

class TooMany extends Error {
  constructor(readonly seconds: number) {
    super(tooMany(seconds));
  }
}

/** As the server made it. Anything else is no hold. */
const HOLD_TOKEN = /^[0-9a-f]{32}$/;

const small = bodyLimit({ maxSize: 64_000 });

/** The part of the path after a prefix, as a page name. */
function rest(c: Context, prefix: string): string {
  try {
    return decodeURIComponent(new URL(c.req.url).pathname.slice(prefix.length));
  } catch {
    throw new BadRequest('this address is damaged');
  }
}

async function order(c: Context): Promise<{ pages: string[]; token?: string }> {
  const body = (await c.req.json().catch(() => null)) as { pages?: unknown; token?: unknown } | null;
  const pages = body?.pages;
  if (!Array.isArray(pages) || !pages.length || !pages.every((p): p is string => typeof p === 'string' && p.length <= 512)) {
    throw new BadRequest('choose at least one article');
  }
  if (pages.length > MAX_ARTICLES) throw new BadRequest(`at most ${MAX_ARTICLES} articles at once`);
  return { pages: [...new Set(pages)], token: typeof body?.token === 'string' && HOLD_TOKEN.test(body.token) ? body.token : undefined };
}
