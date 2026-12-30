import { existsSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createAdaptorServer } from '@hono/node-server';
import { createApp } from './app.js';
import { litecoinFromSettings } from './litecoin.js';
import { solana, swapFromSettings } from './swap.js';

// Railway injects PORT. Listen on every interface: IPv6 first (it also takes
// IPv4 on dual-stack hosts, and Railway's private network uses it), falling
// back to IPv4 on hosts without IPv6.
const port = Number(process.env.PORT ?? 8787);
const hosts = process.env.HOST ? [process.env.HOST] : ['::', '0.0.0.0'];

// The built web app: STATIC_DIR in the container, apps/web/dist in the repo.
const here = dirname(fileURLToPath(import.meta.url));
const staticDir = process.env.STATIC_DIR ?? resolve(here, '../../web/dist');
const hasSite = existsSync(staticDir);
if (!hasSite) console.warn(`No web build at ${staticDir}; serving the API only.`);

// Railway's edge proxy adds the visitor's address to X-Forwarded-For.
const trustedProxies = Number(process.env.TRUSTED_PROXIES ?? (process.env.RAILWAY_ENVIRONMENT ? 1 : 0));
const { service: swapService, problem: swapProblem } = swapFromSettings(process.env);
if (swapProblem) console.warn(`Swapping is off: ${swapProblem}`);
const app = createApp(undefined, {
  staticDir: hasSite ? staticDir : undefined,
  publicUrl: process.env.PUBLIC_URL || undefined,
  trustedProxies,
  arweaveStorage: process.env.ARWEAVE_STORAGE === 'on',
  inscriptions: process.env.INSCRIPTIONS === 'on',
  litecoin: litecoinFromSettings(process.env),
  pocket: process.env.POCKET === 'on',
  swap: swapService ? { service: swapService, solana: solana(process.env.SOLANA_RPC || undefined) } : undefined,
});
const server = createAdaptorServer({ fetch: app.fetch });

server.on('listening', () => {
  const { address, port: bound } = server.address() as AddressInfo;
  console.log(`PERM listening on ${address}:${bound}`);
});

function listen(i: number) {
  server.once('error', (err: NodeJS.ErrnoException) => {
    if (err.code === 'EAFNOSUPPORT' && i + 1 < hosts.length) return listen(i + 1);
    throw err;
  });
  server.listen(port, hosts[i]);
}
listen(0);

// Railway sends SIGTERM on redeploy: finish in-flight requests, then exit.
for (const signal of ['SIGTERM', 'SIGINT'] as const) {
  process.on(signal, () => {
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 10_000).unref();
  });
}
