# How prices are built

- **Bitcoin, Litecoin:** commit and reveal vbytes × the mempool fee rate for the chosen speed tier ([mempool.space](https://mempool.space), [litecoinspace.org](https://litecoinspace.org)), plus postage that stays in the inscription: 546 sats on Bitcoin, 10,000 litoshis on Litecoin. The reveal size is exact; the commit is an estimate, because the visitor's wallet builds it.
- **Arweave:** the ArDrive Turbo price for the byte count, paid once.
- **Ethereum:** calldata gas under EIP-7623 × the current gas price from JSON-RPC.
- **Dogecoin, BSV:** configured fee rates (`DOGE_KOINU_PER_KB`, `BSV_SAT_PER_KB`) until live sources are wired in.
- **USD:** CoinGecko prices.
- **No PERM fee:** PERM routes and runs the job. Each user pays the network directly, with the wallet that network needs; nothing is added on top.

If a live source is unreachable, the API uses a fallback value and the studio warns that the price is a rough estimate.

## Before launch: estimates to verify

The roadmap's first gate is that quotes land within 5% of actual fees on testnet. These constants are marked `ASSUMPTION` in [`packages/core/src/routes/estimators.ts`](../packages/core/src/routes/estimators.ts) and need checking against real transactions:

- Doginals bytes per chained transaction and per-transaction overhead
- BSV transaction overhead and the default fee rate

---

[← docs](README.md) · [PERM](../README.md)
