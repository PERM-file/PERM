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

export function staticSite(dir: string) {
  const root = resolve(dir);

  return async (c: Context) => {
    const urlPath = decodeURIComponent(new URL(c.req.url).pathname);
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
    return c.body(new Uint8Array(index), 200, {
      'Content-Type': TYPES['.html']!,
      'Cache-Control': 'no-cache',
    });
  };
}
