# Security model

- Storage and inscriptions are offered only after the [safety check](safety-check.md). They ask the visitor to confirm two facts before anything leaves the device: the file is public and permanent, and they have the right to publish it. Paid routes show the exact price first.
- Inscription keys are made in the browser for one inscription each and never sent anywhere. Wallets are asked only for addresses and one payment to an address the page shows.
- Swapping SOL for a pocket goes from the visitor's wallet to the swap service, and from there to the pocket. PERM's server asks the service for the order, because it wants signed requests, and passes on the pocket's address, the paying address for refunds and the visitor's IP address, which the service needs to leave out countries it does not serve. The server checks that an order pays Litecoin to the right pocket, stores nothing about it, and holds no money. The browser builds the Solana transaction itself: one plain transfer.
- A [pocket](guides/pocket.md) is the exception: its key pays for many inscriptions, so it is kept in the browser's storage until the visitor removes it. It is meant for a few dollars. Its key is made at random, or with HKDF-SHA256 from a Solana wallet's signature over a fixed message. The signature is checked, used once and never stored or sent. Whoever gets that signature can open the pocket, so the message says to sign it on a PERM site only.

- The API answers only PERM's own pages: no CORS headers, and request bodies are capped at 16 KB.
- Rate limits per visitor: 10 free proofs a minute and 200 a day, 60 quotes a minute, 30 proof upgrades a minute. Free proofs are also capped at 3,000 an hour across all visitors, to protect the public timestamp calendars.
- Every response carries a strict Content Security Policy. Code and styles load from PERM's own origin only; images and media also from `blob:` URLs the page makes itself. API calls are limited to PERM itself, Turbo's upload service, the two Arweave gateways (including their per-item sandbox subdomains), mempool.space and litecoinspace.org.
- The [viewer](viewer.md) never runs what it shows. Images, video and web pages wait for a click. Web pages are shown in a frame with every sandbox permission off, under the same CSP, so they cannot run scripts, submit forms or load anything. Programs and PDFs are never previewed, and risky downloads need a second click. `/i/<id>` pages are sent with `X-Robots-Tag: noindex, nofollow`.
- `/api/upgrade` forwards requests only to a fixed list of OpenTimestamps calendars.

Please report vulnerabilities privately, as described in [SECURITY.md](https://github.com/PERM-file/PERM/blob/main/SECURITY.md).
