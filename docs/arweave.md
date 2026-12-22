# Arweave storage

Files go to Arweave through the [Turbo](https://docs.ar.io/build/upload/turbo-credits) bundler, straight from the browser:

1. It makes a one-time secp256k1 key. The key is never stored or sent anywhere.
2. It signs the file as an [ANS-104](https://github.com/ArweaveTeam/arweave-standards/blob/master/ans/ANS-104.md) data item ([`apps/web/src/ans104.ts`](https://github.com/PERM-file/PERM/blob/main/apps/web/src/ans104.ts), built on `@noble/curves` and `@noble/hashes`). Tests check every item against the reference implementation, `arbundles`.
3. It posts the item straight to `upload.ardrive.io`. The file never passes through PERM's server.
4. It reads the copy back from a gateway and compares SHA-256 with the original.

Items up to 105 KiB fit Turbo's free tier and need no wallet. Larger items, up to 100 MiB, are paid with [x402](https://github.com/coinbase/x402) ([`apps/web/src/x402.ts`](https://github.com/PERM-file/PERM/blob/main/apps/web/src/x402.ts), [`apps/web/src/wallet.ts`](https://github.com/PERM-file/PERM/blob/main/apps/web/src/wallet.ts)):

1. The page fetches Turbo's exact USDC price for the signed item and shows it before any wallet opens.
2. The visitor picks one of their browser wallets (EIP-6963) and the page switches it to Base. It checks the visitor's USDC balance first.
3. The wallet signs one EIP-3009 `TransferWithAuthorization`: exactly the quoted amount, to Turbo, valid for one hour, no gas and no standing approval.
4. The signed payment goes to Turbo with the upload, in the `X-PAYMENT` header. Turbo settles it on Base and stores the file.

The page accepts only an exact USDC payment on Base. Tests rebuild the EIP-712 hashes and compare them with the USDC contract's own on-chain constants. PERM never holds funds and adds no fee: the visitor pays Turbo directly.

Public tags: `Content-Type`, `App-Name: PERM`, `App-Version` and `File-SHA-256`. The file name is never published.

Turbo meters the free tier per signer and per IP range, at 10 MiB each over a lifetime. A visitor whose network has used its share gets a clear message, with the free proof offered instead.

**Off by default.** Stored files can never be removed. Turn `ARWEAVE_STORAGE` on once you accept that the [safety check](safety-check.md) guards against mistakes, not against someone determined to publish something.
