import { chownSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gunzipSync } from 'node:zlib';
import { createAdaptorServer } from '@hono/node-server';
import { solana, swapFromSettings } from '../../api/src/swap';
import { createApp } from './app';
import { Ledger } from './ledger';
import { litecoin } from './litecoin';
import { localFiles } from './local-files';
import { openSource } from './source';
import { sponsorAddress } from './sponsor';
import { Wiki } from './wiki';
import { openZim } from './zim';

const env = process.env;
const here = dirname(fileURLToPath(import.meta.url));
const editionDir = env.EDITION_DIR ?? resolve(here, '../edition');
const staticDir = env.STATIC_DIR ?? resolve(here, '../web/dist');
const dataDir = env.DATA_DIR ?? env.RAILWAY_VOLUME_MOUNT_PATH ?? resolve(here, '../data');
const list = (value?: string) => (value ?? '').split(',').map((s) => s.trim()).filter(Boolean);

const edition = JSON.parse(readFileSync(resolve(editionDir, 'edition.json'), 'utf8')) as {
  edition: string;
  url: string;
  bytes: number;
  articles: number;
};
const topics = JSON.parse(readFileSync(resolve(editionDir, 'topics.json'), 'utf8')) as { articles: { page: string }[] }[];

if (env.RAILWAY_ENVIRONMENT && !env.RAILWAY_VOLUME_MOUNT_PATH && !env.DATA_DIR) {
  console.warn('No volume attached: the list of permanent articles is lost with the next deploy.');
}

// Take over the volume, then give up root rights for good.
if (env.DROP_ROOT === 'on' && process.getuid?.() === 0) {
  const NODE = 1000;
  mkdirSync(dataDir, { recursive: true });
  chownSync(dataDir, NODE, NODE);
  process.setgroups!([NODE]);
  process.setgid!(NODE);
  process.setuid!(NODE);
}

const network = litecoin(env.LITECOIN_API || undefined);
const { address: sponsor, problem } = sponsorAddress(env.SPONSOR_ADDRESS, list(env.PERM_ADDRESSES));
if (problem) console.warn(`SPONSOR_ADDRESS is not used: ${problem}`);
const ledger = new Ledger(dataDir, network, list(env.PERM_ADDRESSES), list(env.HIDDEN_NAMES), undefined, sponsor);

const guide = gunzipSync(readFileSync(resolve(editionDir, 'guide.gz'))).toString('utf8').split('\n');
const zim = await openPackage();
const isLocal = localFiles(gunzipSync(readFileSync(resolve(editionDir, 'local-files.gz'))));
const known = new Set(topics.flatMap((t) => t.articles.map((a) => a.page)));
const wiki = new Wiki(zim, ledger, edition.edition, isLocal, known);

/** Waits for the package's server when it is not reachable right now. */
async function openPackage() {
  for (;;) {
    try {
      const source = await openSource(env.PACKAGE ?? edition.url);
      if (source.size === edition.bytes) return await openZim(source, guide);
      console.error(`the package has ${source.size} bytes, this edition needs ${edition.bytes}`);
    } catch (err) {
      console.error(`the package is not reachable: ${(err as Error).message}`);
    }
    await new Promise((r) => setTimeout(r, 15_000));
  }
}

const { service: swapService, problem: swapProblem } = swapFromSettings(env);
if (swapProblem) console.warn(`Swapping is off: ${swapProblem}`);

const app = createApp({
  wiki,
  ledger,
  network,
  edition: { edition: edition.edition, articles: edition.articles, bytes: edition.bytes },
  staticDir: existsSync(staticDir) ? staticDir : undefined,
  trustedProxies: Number(env.TRUSTED_PROXIES ?? (env.RAILWAY_ENVIRONMENT ? 1 : 0)),
  payments: env.PAYMENTS === 'on',
  sponsor,
  swap: swapService ? { service: swapService, solana: solana(env.SOLANA_RPC || undefined) } : undefined,
  indexed: env.SEARCH_ENGINES === 'on',
});

setInterval(() => {
  ledger.refresh().catch((err) => console.error(err));
  ledger.purge();
}, 60_000).unref();

// Listen on every interface: IPv6 first (Railway's private network uses it),
// IPv4 on hosts without it.
const server = createAdaptorServer({ fetch: app.fetch });
const hosts = env.HOST ? [env.HOST] : ['::', '0.0.0.0'];
server.on('listening', () => {
  const { address, port } = server.address() as AddressInfo;
  console.log(`listening on ${address}:${port}`);
});
function listen(i: number) {
  server.once('error', (err: NodeJS.ErrnoException) => {
    if (err.code === 'EAFNOSUPPORT' && i + 1 < hosts.length) return listen(i + 1);
    throw err;
  });
  server.listen(Number(env.PORT ?? 8788), hosts[i]);
}
listen(0);

for (const signal of ['SIGTERM', 'SIGINT'] as const) {
  process.on(signal, () => {
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 10_000).unref();
  });
}
