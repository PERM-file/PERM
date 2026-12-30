import type { Context, MiddlewareHandler } from 'hono';
import { getConnInfo } from '@hono/node-server/conninfo';

/** At most `max` requests per `windowMs`, counted per key. */
export interface Limit {
  max: number;
  windowMs: number;
}

/**
 * Fixed-window counters in memory. One process serves PERM, so this needs no
 * shared store; counters reset when the server restarts.
 */
export class RateLimiter {
  private readonly hits = new Map<string, { count: number; resetAt: number }>();
  private lastPrune = 0;

  constructor(
    readonly limit: Limit,
    private readonly now: () => number = Date.now,
  ) {}

  /** Counts one request, or a larger one as `cost`; returns how long to wait when the key is over its limit. */
  take(key: string, cost = 1): { ok: true } | { ok: false; retryAfterSeconds: number } {
    const t = this.now();
    this.prune(t);
    const entry = this.hits.get(key);
    if (!entry || entry.resetAt <= t) {
      this.hits.set(key, { count: cost, resetAt: t + this.limit.windowMs });
      return { ok: true };
    }
    if (entry.count + cost > this.limit.max) {
      return { ok: false, retryAfterSeconds: Math.max(1, Math.ceil((entry.resetAt - t) / 1000)) };
    }
    entry.count += cost;
    return { ok: true };
  }

  /** Takes back what was counted, for something that turned out well. */
  giveBack(key: string, cost = 1) {
    const entry = this.hits.get(key);
    if (entry) entry.count = Math.max(0, entry.count - cost);
  }

  private prune(t: number) {
    if (t - this.lastPrune < this.limit.windowMs) return;
    this.lastPrune = t;
    for (const [key, entry] of this.hits) if (entry.resetAt <= t) this.hits.delete(key);
  }
}

/**
 * The caller's address. Behind Railway's edge proxy the socket is the proxy, so
 * the address comes from X-Forwarded-For: the entry the trusted proxies added,
 * counted from the right. Entries further left are set by the client and could
 * be forged.
 */
export function clientIp(c: Context, trustedProxies: number): string {
  if (trustedProxies > 0) {
    const chain = (c.req.header('x-forwarded-for') ?? '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    const ip = chain.at(-trustedProxies);
    if (ip) return ip;
  }
  try {
    return getConnInfo(c).remote.address ?? 'unknown';
  } catch {
    return 'unknown'; // no socket, as in tests
  }
}

export function tooMany(waitSeconds: number): string {
  const when = waitSeconds < 90 ? `${waitSeconds} seconds` : `${Math.ceil(waitSeconds / 60)} minutes`;
  return `too many requests. please try again in ${when}.`;
}

type Rule = { limiter: RateLimiter; scope: 'ip' | 'global' };

/** Rejects with 429 and Retry-After once any rule is over its limit. */
export function rateLimit(rules: Rule[], trustedProxies: number): MiddlewareHandler {
  return async (c, next) => {
    const ip = clientIp(c, trustedProxies);
    for (const rule of rules) {
      const verdict = rule.limiter.take(rule.scope === 'ip' ? ip : 'all');
      if (!verdict.ok) {
        c.header('Retry-After', String(verdict.retryAfterSeconds));
        const wait = verdict.retryAfterSeconds;
        return c.json({ error: tooMany(wait) }, 429);
      }
    }
    await next();
  };
}

/** Production limits. Generous for people, tight enough to stop a script. */
export const LIMITS = {
  /** Free proofs: each one is a request to the public timestamp calendars. */
  anchorPerIpMinute: { max: 10, windowMs: 60_000 },
  anchorPerIpDay: { max: 200, windowMs: 86_400_000 },
  anchorAllHour: { max: 3_000, windowMs: 3_600_000 },
  /** Quotes are served from a 30-second price cache, so they are cheap. */
  quotePerIpMinute: { max: 60, windowMs: 60_000 },
  /** Litecoin questions and transactions, while the browser's own explorer is behind. */
  ltcPerIpMinute: { max: 120, windowMs: 60_000 },
  ltcSendPerIpHour: { max: 200, windowMs: 3_600_000 },
  /** Upgrade checks for pending proofs: each one asks a public calendar. */
  upgradePerIpMinute: { max: 30, windowMs: 60_000 },
} satisfies Record<string, Limit>;
