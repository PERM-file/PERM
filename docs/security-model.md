# Security model

- Storage and inscriptions are offered only after the [safety check](safety-check.md). They ask the visitor to confirm two facts before anything leaves the device: the file is public and permanent, and they have the right to publish it. Paid routes show the exact price first.
- Inscription keys are made in the browser for one inscription each and never sent anywhere. Wallets are asked only for addresses and one payment to an address the page shows.

- The API answers only PERM's own pages: no CORS headers, and request bodies are capped at 16 KB.
- Rate limits per visitor: 10 free proofs a minute and 200 a day, 60 quotes a minute. Free proofs are also capped at 3,000 an hour across all visitors, to protect the public timestamp calendars.
- Every response carries a strict Content Security Policy. Code, styles and images load from PERM's own origin only. API calls are limited to PERM itself, Turbo's upload service, the two Arweave gateways (including their per-item sandbox subdomains), mempool.space and litecoinspace.org.

Please report vulnerabilities privately, as described in [SECURITY.md](../SECURITY.md).

---

[← docs](README.md) · [PERM](../README.md)
