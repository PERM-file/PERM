<div align="center">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="brand/logo/png/perm-logo-white-512.png">
  <img src="brand/logo/png/perm-logo-black-512.png" alt="The PERM logo: a circle of people holding hands under a star" width="168">
</picture>

# PERM

**Upload once. Keep it forever.**

An open-source studio for putting files on public blockchains, where nobody can delete them.<br>
Free proofs, Arweave storage, and Bitcoin and Litecoin inscriptions, priced side by side.<br>
No account. No custody. No fees added.

[![CI](https://github.com/PERM-file/PERM/actions/workflows/ci.yml/badge.svg)](https://github.com/PERM-file/PERM/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-0a0a0a)](LICENSE)
[![Live at perm.cx](https://img.shields.io/badge/live-perm.cx-0a0a0a)](https://perm.cx)
[![Docs](https://img.shields.io/badge/docs-gitbook-0a0a0a)](https://perm-2.gitbook.io/perm-docs)
[![X: @perm_file](https://img.shields.io/badge/x-%40perm__file-0a0a0a)](https://x.com/perm_file)

[**Open perm.cx**](https://perm.cx) · [How it works](#how-it-works) · [Docs](docs/README.md) · [Self-hosting](docs/self-hosting.md) · [Contributing](CONTRIBUTING.md)

<br>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/hero-night.png">
  <img src="docs/screenshots/hero-day.png" alt="The PERM start page: the logo, an ASCII PERM wordmark, the line 'upload once. keep it forever.' and a dashed drop zone for a file" width="900">
</picture>

</div>

> [!IMPORTANT]
> Anything stored publicly can never be deleted. Not by you, and not by us.

## Why PERM

Permanent storage already exists. Arweave, Bitcoin and Litecoin will keep a file for as long as their networks run. But each one has its own wallet, fee model, size limits and tooling, and getting it wrong is irreversible.

PERM puts them behind one drop zone. It reads the file on your device, checks it for things that should never be published, prices every route live, and runs the one you choose from your browser. It is a **router, not a middleman**: you pay each network directly, with the wallet that network needs. PERM never holds your funds or your keys, and the file never passes through PERM's server.

## Features

<table>
<tr>
<td width="50%" valign="top">

**Every route, priced side by side**<br>
Live, all-in quotes from mempool fee rates, Turbo and gas prices, each with a permanence grade. Prices are held for 10 minutes.

</td>
<td width="50%" valign="top">

**A safety check before anything is stored**<br>
Wallet recovery phrases, private keys and programs are refused. Tokens, personal data and photo locations get a warning, and hidden photo data can be removed.

</td>
</tr>
<tr>
<td valign="top">
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/choose-night.png">
  <img src="docs/screenshots/choose-day.png" alt="Choosing a route for a 2.51 KB text file: free proof, free Arweave storage, Bitcoin at about $1.25 and Litecoin under $0.01">
</picture>
</td>
<td valign="top">
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/safety-night.png">
  <img src="docs/screenshots/safety-day.png" alt="The safety check refusing a file that contains a wallet recovery phrase, while still offering the free proof">
</picture>
</td>
</tr>
<tr>
<td valign="top">

**Pay from any wallet**<br>
Inscriptions are built and signed in the browser with a one-time key. Pay by QR code from any wallet, or in one click with Xverse, UniSat, Leather or LiteScribe.

</td>
<td valign="top">

**Progress you can see**<br>
Twelve people stand up, one for each twelfth of the file, with the bytes done, the speed and the time left. Large files stay responsive while they're read.

</td>
</tr>
<tr>
<td valign="top">
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/inscribe-night.png">
  <img src="docs/screenshots/inscribe-day.png" alt="A Litecoin inscription waiting for payment: the exact amount, a QR code and a one-time address">
</picture>
</td>
<td valign="top">
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/progress-night.png">
  <img src="docs/screenshots/progress-day.png" alt="Reading an 800 MB video at 44%: twelve ASCII people, half of them standing, above '354 mb of 800 mb · 8.34 mb/s · about 54 s left'">
</picture>
</td>
</tr>
<tr>
<td valign="top">

**View anything stored on chain**<br>
Paste any inscription or Arweave id. The browser reads it from the chain, checks it against the transaction id, and shows it without running it: pictures and pages wait for a click, programs are never opened.

</td>
<td valign="top">

**Verify a file and its proof**<br>
Drop a file and its `.ots` proof. The proof is checked against the Bitcoin block itself, completed if it was still pending, and Arweave is searched for copies stored with the same fingerprint.

</td>
</tr>
<tr>
<td valign="top">
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/view-night.png">
  <img src="docs/screenshots/view-day.png" alt="The viewer showing the genesis inscription: Litecoin block 3,234,414, its fingerprint, a check that the bytes hash to the transaction id, and the ASCII art it contains">
</picture>
</td>
<td valign="top">
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/verify-night.png">
  <img src="docs/screenshots/verify-day.png" alt="Verifying hello-world.txt with its proof: it existed by May 28, 2015, sealed in Bitcoin block 358,391, and no Arweave copy was found">
</picture>
</td>
</tr>
</table>

Also: free [OpenTimestamps](https://opentimestamps.org) proofs anchored to Bitcoin, read-back verification of every stored file, day and night themes, and progress that works with screen readers and reduced motion.

## How it works

```
  your file
      │
┌─────┼──────────────── in your browser ──────────────┐
│     ├──► fingerprint (SHA-256)                      │
│     │         │                                     │
│     │         └──── size, type, hash ───────────────┼──► PERM API ──► fee and price sources
│     │                                               │        │
│     └──► safety check                               │        └────► OpenTimestamps calendars
│                │                                    │               (fingerprint only)
│                ▼                                    │
│          sign and pay ──────────────────────────────┼──► Arweave via Turbo
│          one-time key, your wallet                  │    Bitcoin, Litecoin
│                                                     │        │
│          read back, compare hash ◄──────────────────┼────────┘
│                                                     │
└─────────────────────────────────────────────────────┘
```

1. **Drop a file.** The browser fingerprints it and runs the safety check. Nothing is uploaded yet.
2. **Choose a route.** The API prices every route from size, type and hash alone; it never sees the file.
3. **Done.** The browser signs and pays with a one-time key and your own wallet, sends the file straight to the network, then reads it back and compares the hash byte for byte.

## Routes

<!-- generated:routes -->
| Route | Grade | Max per item | Status | Permanence depends on |
| --- | --- | --- | --- | --- |
| Fingerprint anchor (OpenTimestamps) | A | any size (fingerprint only) | live | Bitcoin, for the proof. The user keeps their own copy of the file. |
| Bitcoin Ordinals | A | 390 KB | live | Archival full nodes; pruned nodes drop witness data. |
| Arweave | A− | 100 MiB in the studio | live | Storage endowment economics and miner incentives. |
| Litecoin Ordinals | A− | 390 KB | live | A smaller node set than Bitcoin. |
| Dogecoin Doginals | B+ | 400 KB | quotes only | Doginals indexers to reassemble and display chained data. |
| BSV 1Sat Ordinals | B | 10 MB | quotes only | A small set of large nodes. |
| Ethereum L1 calldata | B | 125 KB | quotes only | Clients prune old history (EIP-4444); long-term reads rely on archives. |
<!-- /generated:routes -->

Grades describe how permanent a route is and what that depends on. See [`packages/core/src/routes/catalog.ts`](packages/core/src/routes/catalog.ts).

> [!NOTE]
> **Genesis.** PERM's first inscription is its own project file, inscribed on Litecoin in block 3,234,414 as [`cf38affe…6a547e79i0`](https://litecoinspace.org/tx/cf38affe98325fd5172caea88efba7934ddfcb86005c3d1405ff46526a547e79).

## Quick start

Requires Node 22+ and pnpm 10.

```bash
pnpm install
```

```bash
pnpm dev
```

The studio runs at http://localhost:5173 and the API at http://localhost:8787/api.

```bash
pnpm test && pnpm typecheck && pnpm build
```

Storage and inscriptions are off by default. Set `ARWEAVE_STORAGE=on` and `INSCRIPTIONS=on` to offer them, and `POCKET=on` for the [pocket](docs/guides/pocket.md); see [self-hosting](docs/self-hosting.md) for every option and a one-service Railway deploy.

## Repository layout

```
packages/core   Fingerprinting, the route catalog, cost formulas, the OpenTimestamps proof builder
apps/api        Hono server: fee and price sources, /api/quote, /api/anchor, and the built studio
apps/web        Vite + React studio: safety check, ANS-104 signing, x402 payments, ordinals
docs            Deep dives on each route, the safety check, pricing, the API and self-hosting
brand           Logo, marks, web icons and social images
Dockerfile      Production image: one bundled server file plus the static site
```

## Documentation

The docs are published at **[perm-2.gitbook.io/perm-docs](https://perm-2.gitbook.io/perm-docs)**, generated from [`docs/`](docs/README.md) in this repository.

| Guide | What's inside |
| --- | --- |
| [Guides](docs/guides/quick-start.md) | Step by step: quick start, choosing a route, free proofs, Arweave, inscriptions, view, verify, FAQ and glossary |
| [Arweave storage](docs/arweave.md) | ANS-104 items signed in the browser, the Turbo free tier, x402 payments in USDC on Base |
| [Bitcoin and Litecoin inscriptions](docs/inscriptions.md) | Commit/reveal built in the browser, wallet-agnostic payment, recovery and refunds |
| [Viewer and verify](docs/viewer.md) | Reading inscriptions and Arweave items from the chain, showing them safely, and checking proofs |
| [Safety check](docs/safety-check.md) | What is refused, what is flagged, and how metadata is removed |
| [Free proofs](docs/proofs.md) | OpenTimestamps proofs and how to verify one without PERM |
| [Pricing](docs/pricing.md) | Where every number comes from, and which estimates still need checking |
| [API](docs/api.md) | The endpoints the studio uses |
| [Security model](docs/security-model.md) | Keys, wallets, rate limits and the Content Security Policy |
| [Self-hosting](docs/self-hosting.md) | Docker, Railway, and every environment variable |

## Principles

- **Open.** MIT-licensed, built in public, and runnable by anyone with one Docker image and no database.
- **Non-custodial.** Keys are made in the browser and never sent anywhere. Bitcoin and Litecoin wallets are asked for an address and one payment, nothing more.
- **No middleman fee.** You pay each network directly. PERM routes the job and adds nothing on top.
- **Verified, not assumed.** Stored files are read back and hashed. Transaction sizes are frozen from Bitcoin Core and Litecoin Core on regtest, ANS-104 items are checked against the reference implementation, and payment hashes against the USDC contract's on-chain constants.
- **Plain language.** Built for people who have never used a wallet, without hiding anything from those who have.

## Roadmap

- [x] Free proofs, live quotes for 7 routes, Arweave storage, Bitcoin and Litecoin inscriptions
- [x] Safety check and visible progress for large files
- [x] A viewer at `perm.cx/i/<id>` and a verify tool, reading straight from the chain
- [ ] Optional encryption in the browser before storing
- [ ] Dogecoin, BSV and Ethereum routes, from quotes to working uploads

## Contributing

Issues and pull requests are welcome. Read [CONTRIBUTING.md](CONTRIBUTING.md) for setup, checks and conventions. Everyone taking part follows the [code of conduct](CODE_OF_CONDUCT.md). Please report vulnerabilities privately, as described in [SECURITY.md](SECURITY.md).

## License

[MIT](LICENSE)
