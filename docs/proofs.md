# Free proofs

A free proof publishes only the file's SHA-256 fingerprint, never the file. The API submits the fingerprint to public [OpenTimestamps](https://opentimestamps.org) calendars, which commit it into a Bitcoin transaction, and returns a standard `.ots` proof file. Anyone holding the original file and the proof can check, without PERM, that the file existed at that time.

The proof builder is [`packages/core/src/ots.ts`](../packages/core/src/ots.ts). Free proofs are rate-limited to protect the public calendars: see [security model](security-model.md).

## Verifying a proof

`.ots` files are standard OpenTimestamps proofs. They start as pending and complete once the calendar's transaction confirms in Bitcoin, usually within a few hours.

On [perm.cx/verify](https://perm.cx/verify), drop the file with its proof. The browser checks the proof against the Bitcoin block itself and completes a pending proof, which can then be saved; see [viewer and verify](viewer.md#how-verify-works).

Without PERM, use the reference client:

```bash
pip install opentimestamps-client
```

```bash
ots upgrade yourfile.ots && ots verify yourfile.ots
```

---

[← docs](README.md) · [PERM](../README.md)
