# API

The API prices routes, anchors free proofs and completes pending ones. It never receives a file: the browser sends only facts about it (size, type, zero-byte count, SHA-256).

It answers PERM's own pages only (no CORS headers), caps request bodies at 16 KB, and rate-limits each visitor; see the [security model](security-model.md).

| Method | Path | Body | Returns |
| --- | --- | --- | --- |
| GET | `/api/routes` | none | The route catalog |
| POST | `/api/quote` | `{ sizeBytes, mimeType, zeroBytes?, tier?, payInToken? }` | Quotes for every route, which sources were live, and a 10-minute price lock |
| POST | `/api/anchor` | `{ sha256 }` | A pending OpenTimestamps proof, base64-encoded |
| GET | `/api/config` | none | Which features this server offers: `{ arweaveStorage, arweaveFreeBytes, inscriptions, pocket, swap }` |
| POST | `/api/upgrade` | `{ calendar, commitment }` | Completes a pending proof: `{ status: 'complete', timestamp }` (base64) or `{ status: 'pending' }` |
| GET | `/api/ltc/behind` | none | `{ behind }`: whether to use the routes below instead of litecoinspace.org. 502 when no explorer is up to date |
| GET | `/api/ltc/fee` | none | `{ feeRate }` in litoshis per vbyte |
| POST | `/api/ltc/payments` | `{ address }` | Unspent outputs: `[{ txid, vout, value, confirmed }]` |
| POST | `/api/ltc/received` | `{ address }` | Money that arrived from outside, newest first: `[{ txid, value, confirmed, at }]` |
| POST | `/api/ltc/known`, `/api/ltc/hex` | `{ txid }` | `{ known }`, `{ hex }` |
| POST | `/api/ltc/tx` | the transaction as hex | Broadcasts it: `{ txid }` |
| GET | `/api/swap/offer` | none | SOL to Litecoin: `{ rate, min, max, service, terms }`, amounts in lamports. 403 where the service does not serve the visitor |
| POST | `/api/swap/order` | `{ to, from, amount }` | An order that pays the pocket `to`: `{ id, deposit, min, max, expiresAt, blockhash, page }` |
| GET | `/api/swap/back/offer` | none | The same for Litecoin to SOL, amounts in litoshis |
| POST | `/api/swap/back/order` | `{ to, from }` | An order that pays the Solana address `to` and refunds the pocket `from`: `{ id, deposit, min, max, expiresAt, page }` |
| POST | `/api/swap/status` | `{ id }` | `{ state, payout?, received? }`: `waiting`, `working`, `done`, `refund`, `refunded` or `expired`, and once done the transaction and amount that were sent |

`/api/upgrade` exists because OpenTimestamps calendars send no CORS headers. It asks only calendars on a fixed list (`OTS_UPGRADE_CALENDARS` in `packages/core/src/ots.ts`), so it cannot be used to reach any other host. Commitments are 1 to 64 bytes of hex, answers are capped at 64 KiB, and it allows 30 requests a minute per visitor.

The `/api/swap` routes exist only with a swap service and the pocket switched on. A visitor can make 10 orders an hour, both directions together.
