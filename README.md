# PERM

Upload once. Keep it forever. PERM is an open-source file host for permanent blockchain storage: it fingerprints a file on your device, prices every permanent-storage route side by side, and gives you a proof anyone can verify.

PERM is a route manager, not a payment middleman: you pay each network directly, with the wallet that network needs, and PERM adds no fee.

> Anything stored publicly can never be deleted. Not by you, and not by us.

## Status: phase 0 (foundations)

| Works now | Next (phase 1, MVP) |
| --- | --- |
| SHA-256 fingerprinting in the browser; the file never leaves your device | Inscribing on Bitcoin, Arweave and Litecoin through wallet connect |
| Live, all-in quotes for 7 routes, with permanence grades and size checks | Optional in-browser encryption and receipts |
| Free OpenTimestamps proofs (`.ots`), anchored to Bitcoin | Pre-broadcast safety scanning |
| Permanent storage on Arweave: free up to 105 KiB, paid in USDC on Base up to 100 MiB (off by default, see below) | Bitcoin and Litecoin inscriptions through their own wallets |

## Routes

| Route | Grade | Max per item | Phase |
| --- | --- | --- | --- |
| Fingerprint anchor (OpenTimestamps) | A | any size (hash only) | 0 |
| Bitcoin Ordinals | A | 390 KB | 1 |
| Arweave | A− | no practical limit | 1 |
| Litecoin Ordinals | A− | 390 KB | 1 |
| Dogecoin Doginals | B+ | 400 KB | 2 |
| BSV 1Sat Ordinals | B | 10 MB | 2 |
| Ethereum L1 calldata | B | 125 KB | 2 |

Grades describe how permanent a route is and what that depends on; see `packages/core/src/routes/catalog.ts`.

## Repository layout

```
packages/core   Fingerprinting, route catalog, cost formulas, OpenTimestamps proof builder
apps/api        Hono server: fee and price oracles, /api/quote, /api/anchor, and the built studio
apps/web        Vite + React studio (monospace ASCII UI, day and night themes)
Dockerfile      Production image for Railway: one bundled server file plus the static site
```

## Quick start

Requires Node 22+ and pnpm 10.

```bash
pnpm install
```

```bash
pnpm dev
```

The studio runs at http://localhost:5173 and the API at http://localhost:8787/api. Copy `apps/api/.env.example` to `apps/api/.env` to change ports or fee settings.

```bash
pnpm test && pnpm typecheck && pnpm build
```

To run it the way production does (one process serving the API and the studio on port 8787):

```bash
pnpm build && pnpm start
```

## Deploy on Railway

The repo deploys as a single Railway service. Railway finds the `Dockerfile` and builds it; nothing else is required.

1. In Railway, choose **New Project → Deploy from GitHub repo** and pick this repository.
2. Railway may detect the pnpm workspace and create one service per package (`@perm/api`, `@perm/web`). PERM runs as **one** service: delete `@perm/web`, then in the remaining service's **Settings** leave **Root Directory** empty, set **Builder** to **Dockerfile** (path `Dockerfile`), and clear any custom build command, start command or watch paths.
3. In the service's **Settings → Deploy**, set **Healthcheck Path** to `/api/health`.
4. In **Settings → Networking**, click **Generate Domain** (target port `8787` if asked), or add your own domain.

The server listens on the `PORT` Railway injects, on IPv6 and IPv4, and shuts down cleanly on redeploy. Optional service variables:

| Variable | Default | Purpose |
| --- | --- | --- |
| `ETH_RPC_URL` | `https://ethereum-rpc.publicnode.com` | Ethereum JSON-RPC used for gas prices |
| `DOGE_KOINU_PER_KB` | `1000000` | Dogecoin fee rate until a live source is wired in |
| `BSV_SAT_PER_KB` | `100` | BSV fee rate until a live source is wired in |
| `PUBLIC_URL` | the request's own address | Site address used in link previews, such as `https://perm.example` |
| `TRUSTED_PROXIES` | `1` on Railway, else `0` | Proxies that add the visitor's address to `X-Forwarded-For`; used by the rate limits |
| `ARWEAVE_STORAGE` | off | Set to `on` to offer Arweave storage. Read "Arweave storage" first |

There is no `railway.json`: Railway has deprecated config-as-code files, so the two settings above live in the dashboard.

## API

| Method | Path | Body | Returns |
| --- | --- | --- | --- |
| GET | `/api/routes` | none | The route catalog |
| POST | `/api/quote` | `{ sizeBytes, mimeType, zeroBytes?, tier?, payInToken? }` | Quotes for every route, which sources were live, and a 10-minute price lock |
| POST | `/api/anchor` | `{ sha256 }` | A pending OpenTimestamps proof, base64-encoded |
| GET | `/api/config` | none | Which features this server offers: `{ arweaveStorage, arweaveFreeBytes }` |

Only facts about a file (size, type, zero-byte count, hash) are sent to the API, never the file.

### Arweave storage

Files go to Arweave through the [Turbo](https://docs.ar.io/build/upload/turbo-credits) bundler, straight from the browser:

1. It makes a one-time secp256k1 key. The key is never stored or sent anywhere.
2. It signs the file as an [ANS-104](https://github.com/ArweaveTeam/arweave-standards/blob/master/ans/ANS-104.md) data item (`apps/web/src/ans104.ts`, built on `@noble/curves` and `@noble/hashes`). Tests check every item against the reference implementation, `arbundles`.
3. It posts the item straight to `upload.ardrive.io`. The file never passes through PERM's server.
4. It reads the copy back from a gateway and compares SHA-256 with the original.

Items up to 105 KiB fit Turbo's free tier and need no wallet. Larger items, up to 100 MiB, are paid with [x402](https://github.com/coinbase/x402) (`apps/web/src/x402.ts`, `apps/web/src/wallet.ts`):

1. The page fetches Turbo's exact USDC price for the signed item and shows it before any wallet opens.
2. The visitor picks one of their browser wallets (EIP-6963) and the page switches it to Base. It checks the visitor's USDC balance first.
3. The wallet signs one EIP-3009 `TransferWithAuthorization`: exactly the quoted amount, to Turbo, valid for one hour, no gas and no standing approval.
4. The signed payment goes to Turbo with the upload, in the `X-PAYMENT` header. Turbo settles it on Base and stores the file.

The page accepts only an exact USDC payment on Base. Tests rebuild the EIP-712 hashes and compare them with the USDC contract's own on-chain constants. PERM never holds funds and adds no fee: the visitor pays Turbo directly.

Public tags: `Content-Type`, `App-Name: PERM`, `App-Version` and `File-SHA-256`. The file name is never published.

Turbo meters the free tier per signer and per IP range, at 10 MiB each over a lifetime. A visitor whose network has used its share gets a clear message, with the free proof offered instead.

**Off by default.** Stored files can never be removed, and PERM does not yet scan files before they are stored (phase 1: pre-broadcast safety scanning). Turn `ARWEAVE_STORAGE` on only once you accept that, for example for a closed test.

### How prices are built

- **Bitcoin, Litecoin:** commit and reveal vbytes × the mempool fee rate for the chosen speed tier ([mempool.space](https://mempool.space), [litecoinspace.org](https://litecoinspace.org)), plus 10,000 units of postage that stay in the inscription.
- **Arweave:** the ArDrive Turbo price for the byte count, paid once.
- **Ethereum:** calldata gas under EIP-7623 × the current gas price from JSON-RPC.
- **Dogecoin, BSV:** configured fee rates (`DOGE_KOINU_PER_KB`, `BSV_SAT_PER_KB`) until live sources are wired in.
- **USD:** CoinGecko prices.
- **No PERM fee:** PERM routes and runs the job. Each user pays the network directly, with the wallet that network needs; nothing is added on top.

If a live source is unreachable, the API uses a fallback value and the studio warns that the price is a rough estimate.

### Verifying a proof

`.ots` files are standard OpenTimestamps proofs. They start as pending and complete once the calendar's transaction confirms in Bitcoin, usually within a few hours:

```bash
pip install opentimestamps-client
```

```bash
ots upgrade yourfile.ots && ots verify yourfile.ots
```

## Before launch: estimates to verify

The roadmap's first gate is that quotes land within 5% of actual fees on testnet. These constants are marked `ASSUMPTION` in `packages/core/src/routes/estimators.ts` and need checking against real transactions:

- Ordinals witness overhead (signature, control block, envelope framing)
- Doginals bytes per chained transaction and per-transaction overhead
- BSV transaction overhead and the default fee rate

## Security

- Arweave storage asks the visitor to confirm two facts before anything leaves the device: the file is public and permanent, and they have the right to publish it. Paid uploads show the exact price first.

- The API answers only PERM's own pages: no CORS headers, and request bodies are capped at 16 KB.
- Rate limits per visitor: 10 free proofs a minute and 200 a day, 60 quotes a minute. Free proofs are also capped at 3,000 an hour across all visitors, to protect the public timestamp calendars.
- Every response carries a strict Content Security Policy. Code, styles and images load from PERM's own origin only. API calls are limited to PERM itself, Turbo's upload service and the two Arweave gateways (including their per-item sandbox subdomains).

Please report vulnerabilities privately, as described in [SECURITY.md](SECURITY.md).

## License

[MIT](LICENSE)
