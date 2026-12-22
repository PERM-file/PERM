# PERM

Upload once. Keep it forever. PERM is an open-source file host for permanent blockchain storage: it fingerprints a file on your device, prices every permanent-storage route side by side, and gives you a proof anyone can verify.

Live at **[perm.cx](https://perm.cx)**.

PERM is a route manager, not a payment middleman: you pay each network directly, with the wallet that network needs, and PERM adds no fee.

> Anything stored publicly can never be deleted. Not by you, and not by us.

## Status: phase 1 (MVP)

| Works now | Next |
| --- | --- |
| SHA-256 fingerprinting in the browser; the file never leaves your device for a proof | Optional in-browser encryption |
| Live, all-in quotes for 7 routes, with permanence grades and size checks | Dogecoin, BSV and Ethereum routes (phase 2) |
| Free OpenTimestamps proofs (`.ots`), anchored to Bitcoin | |
| Permanent storage on Arweave: free up to 105 KiB, paid in USDC on Base up to 100 MiB (off by default, see below) | |
| Bitcoin and Litecoin inscriptions up to 390,000 bytes, paid from the visitor's own wallet (off by default, see below) | |
| A safety check in the browser before anything is stored: secrets, programs, personal data and photo locations | |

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
| `PUBLIC_URL` | the request's own address | Site address used in link previews, such as `https://perm.cx` |
| `TRUSTED_PROXIES` | `1` on Railway, else `0` | Proxies that add the visitor's address to `X-Forwarded-For`; used by the rate limits |
| `ARWEAVE_STORAGE` | off | Set to `on` to offer Arweave storage. Read "Arweave storage" first |
| `INSCRIPTIONS` | off | Set to `on` to offer Bitcoin and Litecoin inscriptions. Read "Bitcoin and Litecoin inscriptions" first |

There is no `railway.json`: Railway has deprecated config-as-code files, so the two settings above live in the dashboard.

## API

| Method | Path | Body | Returns |
| --- | --- | --- | --- |
| GET | `/api/routes` | none | The route catalog |
| POST | `/api/quote` | `{ sizeBytes, mimeType, zeroBytes?, tier?, payInToken? }` | Quotes for every route, which sources were live, and a 10-minute price lock |
| POST | `/api/anchor` | `{ sha256 }` | A pending OpenTimestamps proof, base64-encoded |
| GET | `/api/config` | none | Which features this server offers: `{ arweaveStorage, arweaveFreeBytes, inscriptions }` |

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

**Off by default.** Stored files can never be removed. Turn `ARWEAVE_STORAGE` on once you accept that the safety check below guards against mistakes, not against someone determined to publish something.

### Bitcoin and Litecoin inscriptions

Files are inscribed with the standard [ordinals](https://docs.ordinals.com/inscriptions.html) commit/reveal pattern, built and signed in the browser (`apps/web/src/ordinals.ts`, on `@scure/btc-signer`):

1. The page makes a one-time key and a taproot address whose script holds the file in an `ord` envelope. The key is also the taproot internal key, so whatever is sent there can always be sent back.
2. The visitor enters the address that should hold the inscription, or fills it from their wallet. The page shows the exact amount: the reveal fee at the current mempool rate, plus postage that travels with the inscription and stays theirs (546 sats on Bitcoin, 10,000 litoshis on Litecoin). Their wallet adds its own sending fee.
3. The visitor pays that amount from any wallet: by QR code or copy and paste, or in one click with Xverse, UniSat or Leather (Bitcoin) or LiteScribe (Litecoin). The page asks the wallet for nothing but this one payment.
4. The page watches the address through [mempool.space](https://mempool.space) or [litecoinspace.org](https://litecoinspace.org). Once enough has arrived, it signs the reveal, broadcasts it, and reads the transaction back to check the chain holds the file byte for byte.

Partial payments are summed and the page asks for the rest; anything above the price comes back as change. Until the reveal goes out, the job is saved in the browser and can be saved as a backup file. Either one finishes the inscription later, on any device, or sends the payment back instead. The backup holds the one-time key: it can spend only what was sent to that one address.

Reveal sizes are exact: tests freeze the sizes Bitcoin Core 32.1 and Litecoin Core 0.21.5.8 measured on regtest, from an empty file to 390,000 bytes, and `ord` 0.29 read every test inscription back byte for byte. The quotes in `packages/core` use the same sizes.

**Off by default.** Inscriptions can never be removed. Turn `INSCRIPTIONS` on once you accept that the safety check below guards against mistakes, not against someone determined to publish something.

### Safety check

Before any way to store a file is offered, the browser checks it (`apps/web/src/preflight.ts`). Nothing about the file is sent anywhere for this. Files up to 16 MiB are read in full; for larger ones, the first and last 8 MiB.

| Finding | Result |
| --- | --- |
| A wallet recovery phrase (valid BIP-39 checksum, 12 to 24 words) | Storing is not offered |
| A private key: WIF, BIP-32 extended private key or PEM (checksums verified where the format has one) | Storing is not offered |
| A Windows, Linux or Mac program | Storing is not offered |
| A 64-character hex code labelled as a private or secret key | Warning |
| API tokens (AWS, GitHub, Stripe, Slack, Google, AI services) | Warning |
| Email addresses, `+` phone numbers, IBANs (mod-97 verified) | Warning, with counts |
| Scripts and installers, archives PERM cannot look into, HTML or SVG with scripts, PDFs with JavaScript or launch actions | Warning |
| A GPS position in JPEG, PNG or WebP metadata | Warning, with "remove hidden data" |
| Other image metadata (camera, dates, comments) | Note, with "remove hidden data" |

Warnings need one confirmation. The free proof is always offered: it publishes only the fingerprint. "Remove hidden data" makes a copy without the metadata segments and stores that instead; the picture data is copied unchanged and colour profiles stay.

The check runs in the visitor's browser, and the code is open: it prevents mistakes, it cannot stop anyone who builds their own client.

### How prices are built

- **Bitcoin, Litecoin:** commit and reveal vbytes × the mempool fee rate for the chosen speed tier ([mempool.space](https://mempool.space), [litecoinspace.org](https://litecoinspace.org)), plus postage that stays in the inscription: 546 sats on Bitcoin, 10,000 litoshis on Litecoin. The reveal size is exact; the commit is an estimate, because the visitor's wallet builds it.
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

- Doginals bytes per chained transaction and per-transaction overhead
- BSV transaction overhead and the default fee rate

## Security

- Storage and inscriptions are offered only after the safety check above. They ask the visitor to confirm two facts before anything leaves the device: the file is public and permanent, and they have the right to publish it. Paid routes show the exact price first.
- Inscription keys are made in the browser for one inscription each and never sent anywhere. Wallets are asked only for addresses and one payment to an address the page shows.

- The API answers only PERM's own pages: no CORS headers, and request bodies are capped at 16 KB.
- Rate limits per visitor: 10 free proofs a minute and 200 a day, 60 quotes a minute. Free proofs are also capped at 3,000 an hour across all visitors, to protect the public timestamp calendars.
- Every response carries a strict Content Security Policy. Code, styles and images load from PERM's own origin only. API calls are limited to PERM itself, Turbo's upload service, the two Arweave gateways (including their per-item sandbox subdomains), mempool.space and litecoinspace.org.

Please report vulnerabilities privately, as described in [SECURITY.md](SECURITY.md).

## License

[MIT](LICENSE)
