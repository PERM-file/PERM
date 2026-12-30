# Bitcoin and Litecoin inscriptions

Files are inscribed with the standard [ordinals](https://docs.ordinals.com/inscriptions.html) commit/reveal pattern, built and signed in the browser ([`packages/inscribe/src/ordinals.ts`](https://github.com/PERM-file/PERM/blob/main/packages/inscribe/src/ordinals.ts), on `@scure/btc-signer`):

1. The page makes a one-time key and a taproot address whose script holds the file in an `ord` envelope. The key is also the taproot internal key, so whatever is sent there can always be sent back.
2. The visitor enters the address that should hold the inscription, or fills it from their wallet. The page shows the exact amount: the reveal fee at the current mempool rate, plus postage that travels with the inscription and stays theirs (546 sats on Bitcoin, 10,000 litoshis on Litecoin). Their wallet adds its own sending fee.
3. The visitor pays that amount from any wallet: by QR code or copy and paste, or in one click with Xverse, UniSat or Leather (Bitcoin) or LiteScribe (Litecoin). The page asks the wallet for nothing but this one payment.
4. The page watches the address through [mempool.space](https://mempool.space) or [litecoinspace.org](https://litecoinspace.org). When litecoinspace.org falls behind the chain, PERM's server asks a second explorer instead, so a payment is still noticed. Once enough has arrived, it signs the reveal, broadcasts it, and reads the transaction back to check the chain holds the file byte for byte.

Partial payments are summed and the page asks for the rest; anything above the price comes back as change. Until the reveal goes out, the job is saved in the browser and can be saved as a backup file. Either one finishes the inscription later, on any device, or sends the payment back instead. The backup holds the one-time key: it can spend only what was sent to that one address.

Reveal sizes are exact: tests freeze the sizes Bitcoin Core 32.1 and Litecoin Core 0.21.5.8 measured on regtest, from an empty file to 390,000 bytes, and `ord` 0.29 read every test inscription back byte for byte. The quotes in [`packages/core`](https://github.com/PERM-file/PERM/tree/main/packages/core) use the same sizes.

**Off by default.** Inscriptions can never be removed. Turn `INSCRIPTIONS` on once you accept that the [safety check](safety-check.md) guards against mistakes, not against someone determined to publish something.
