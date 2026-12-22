# API

The API prices routes and anchors free proofs. It never receives a file: the browser sends only facts about it (size, type, zero-byte count, SHA-256).

It answers PERM's own pages only (no CORS headers), caps request bodies at 16 KB, and rate-limits each visitor; see the [security model](security-model.md).

| Method | Path | Body | Returns |
| --- | --- | --- | --- |
| GET | `/api/routes` | none | The route catalog |
| POST | `/api/quote` | `{ sizeBytes, mimeType, zeroBytes?, tier?, payInToken? }` | Quotes for every route, which sources were live, and a 10-minute price lock |
| POST | `/api/anchor` | `{ sha256 }` | A pending OpenTimestamps proof, base64-encoded |
| GET | `/api/config` | none | Which features this server offers: `{ arweaveStorage, arweaveFreeBytes, inscriptions }` |

---

[← docs](README.md) · [PERM](../README.md)
