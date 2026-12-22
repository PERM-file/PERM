# API

The API prices routes, anchors free proofs and completes pending ones. It never receives a file: the browser sends only facts about it (size, type, zero-byte count, SHA-256).

It answers PERM's own pages only (no CORS headers), caps request bodies at 16 KB, and rate-limits each visitor; see the [security model](security-model.md).

| Method | Path | Body | Returns |
| --- | --- | --- | --- |
| GET | `/api/routes` | none | The route catalog |
| POST | `/api/quote` | `{ sizeBytes, mimeType, zeroBytes?, tier?, payInToken? }` | Quotes for every route, which sources were live, and a 10-minute price lock |
| POST | `/api/anchor` | `{ sha256 }` | A pending OpenTimestamps proof, base64-encoded |
| GET | `/api/config` | none | Which features this server offers: `{ arweaveStorage, arweaveFreeBytes, inscriptions }` |
| POST | `/api/upgrade` | `{ calendar, commitment }` | Completes a pending proof: `{ status: 'complete', timestamp }` (base64) or `{ status: 'pending' }` |

`/api/upgrade` exists because OpenTimestamps calendars send no CORS headers. It asks only calendars on a fixed list (`OTS_UPGRADE_CALENDARS` in `packages/core/src/ots.ts`), so it cannot be used to reach any other host. Commitments are 1 to 64 bytes of hex, answers are capped at 64 KiB, and it allows 30 requests a minute per visitor.

---

[← docs](README.md) · [PERM](../README.md)
