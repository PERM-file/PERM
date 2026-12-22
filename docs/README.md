# PERM documentation

How each part of PERM works, in enough detail to review it, run it or build on it. For an overview, start with the [main README](../README.md).

## Routes

- [Arweave storage](arweave.md): ANS-104 data items signed in the browser with a one-time key, Turbo's free tier, and x402 payments in USDC on Base.
- [Bitcoin and Litecoin inscriptions](inscriptions.md): the ordinals commit/reveal pattern built in the browser, payment from any wallet, and how an unfinished inscription is recovered or refunded.
- [Free proofs](proofs.md): OpenTimestamps proofs anchored to Bitcoin, and how to verify one without PERM.

## Tools

- [Viewer and verify](viewer.md): reading any inscription or Arweave item from the chain and checking it, showing it without running it, and checking a file against its proof.

## Around every route

- [Safety check](safety-check.md): what the browser refuses to store, what it flags, and how photo metadata is removed.
- [Pricing](pricing.md): where every number in a quote comes from, and which estimates still need checking against real transactions.
- [Security model](security-model.md): keys, wallets, rate limits and the Content Security Policy.

## Running PERM

- [API](api.md): the endpoints the studio uses.
- [Self-hosting](self-hosting.md): Docker, Railway and every environment variable.

---

[← PERM](../README.md)
