import { readFile, stat } from 'node:fs/promises';
import { extname, join, normalize, resolve, sep } from 'node:path';
import type { Context } from 'hono';

/**
 * Serves the built web app (apps/web/dist) from the same process as the API,
 * so one Railway service hosts both. Unknown paths fall back to index.html.
 */

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.json': 'application/json',
  '.txt': 'text/plain; charset=utf-8',
  '.webmanifest': 'application/manifest+json',
  '.woff2': 'font/woff2',
};

async function fileIfExists(path: string): Promise<Buffer | null> {
  try {
    const s = await stat(path);
    return s.isFile() ? await readFile(path) : null;
  } catch {
    return null;
  }
}

/** Placeholder in index.html for the absolute origin that share previews need. */
export const ORIGIN_PLACEHOLDER = '__PERM_ORIGIN__';

const HOST = /^[a-z0-9.-]+(:\d{1,5})?$/i;

/** https://host of this request, as seen by the visitor (Railway terminates TLS). */
function requestOrigin(c: Context, trustedProxies: number): string {
  const url = new URL(c.req.url);
  const forwardedProto = trustedProxies > 0 ? c.req.header('x-forwarded-proto')?.split(',')[0]?.trim() : undefined;
  const proto = forwardedProto === 'http' || forwardedProto === 'https' ? forwardedProto : url.protocol.slice(0, -1);
  const host = c.req.header('host') ?? url.host;
  // A forged Host header must never write markup into the page.
  return HOST.test(host) ? `${proto}://${host}` : '';
}

export function staticSite(dir: string, opts: { publicUrl?: string; trustedProxies?: number } = {}) {
  const root = resolve(dir);

  return async (c: Context) => {
    let urlPath: string;
    try {
      urlPath = decodeURIComponent(new URL(c.req.url).pathname);
    } catch {
      return c.text('Bad request', 400);
    }
    // Unknown API paths stay JSON 404s, never the web page.
    if (urlPath === '/api' || urlPath.startsWith('/api/')) return c.json({ error: 'Not found' }, 404);
    const target = normalize(join(root, urlPath));
    // Never serve anything outside the build folder.
    const inside = target === root || target.startsWith(root + sep);

    const asset = inside && urlPath !== '/' ? await fileIfExists(target) : null;
    if (asset) {
      // Vite fingerprints files under /assets, so they can be cached for good.
      const immutable = urlPath.startsWith('/assets/');
      return c.body(new Uint8Array(asset), 200, {
        'Content-Type': TYPES[extname(target)] ?? 'application/octet-stream',
        'Cache-Control': immutable ? 'public, max-age=31536000, immutable' : 'public, max-age=300',
      });
    }

    const index = await fileIfExists(join(root, 'index.html'));
    if (!index) return c.text('Web app not built. Run `pnpm build`.', 404);
    const origin = (opts.publicUrl ?? requestOrigin(c, opts.trustedProxies ?? 0)).replace(/\/+$/, '');
    const html = index.toString('utf8').replaceAll(ORIGIN_PLACEHOLDER, origin);
    return c.body(html, 200, {
      'Content-Type': TYPES['.html']!,
      'Cache-Control': 'no-cache',
      // Viewer pages show whatever is on chain: keep them out of search results.
      ...(urlPath.startsWith('/i/') ? { 'X-Robots-Tag': 'noindex, nofollow' } : {}),
    });
  };
}
