# Glossary

**Arweave**: a network designed to store data permanently, paid for once, up front. → [Arweave storage](../arweave.md)

**Block**: a batch of transactions added to a blockchain. Once a file or proof is in a block, rewriting it would mean rewriting everything after it.

**Calendar**: a public OpenTimestamps server. It collects fingerprints from many people and seals them together into one Bitcoin transaction.

**Delegate**: an inscription that shows the content of another inscription instead of its own. The viewer follows it and says so.

**Explorer**: a website for looking up transactions and blocks, such as mempool.space, litecoinspace.org or ordinals.com.

**Fingerprint**: a 64-character code (SHA-256) worked out from a file's bytes. Each file has its own, and a change of a single byte gives a completely different one. It cannot be turned back into the file.

**Free proof**: an OpenTimestamps proof that a file with a given fingerprint existed by a moment in time. Only the fingerprint is published. → [Get a free proof](free-proof.md)

**Gateway**: a website that serves files stored on Arweave over ordinary web links, such as arweave.net.

**Inscription**: a file written into a Bitcoin or Litecoin transaction using the ordinals method, and sent to an address that owns it. → [Inscribe on Bitcoin or Litecoin](inscribe.md)

**Inscription id**: the permanent name of an inscription: the transaction id, the letter `i` and a number, for example `cf38affe…6a547e79i0`.

**Network fee**: what a blockchain charges to include a transaction, set by demand at that moment. PERM shows it before you pay and adds nothing on top.

**One-time key**: a key your browser makes for a single job, such as one inscription or one upload, and never sends anywhere.

**Ordinals**: the convention for numbering individual satoshis and attaching inscriptions to them. Litecoin uses the same convention.

**Pending proof**: a free proof that is not yet sealed in a Bitcoin block. It completes within a few hours. → [Verify a file](verify.md)

**Permanence grade**: PERM's judgement of how permanent a route is, from A down to B, with what it depends on. → [Choosing a route](choosing-a-route.md)

**Postage**: the small amount sent along with an inscription. It stays yours, at your address.

**Route**: a way to keep a file: a network and how the file is written to it.

**Safety check**: the check your browser runs on a file before it can be stored, for things that must never be public. → [Safety check](../safety-check.md)

**Taproot address**: a modern Bitcoin or Litecoin address, starting with `bc1p` or `ltc1p`. Ordinals wallets use them to hold inscriptions.

**USDC on Base**: a dollar-backed stablecoin on Base, an Ethereum network with low fees. PERM uses it to pay for larger Arweave uploads.

**`.ots` file**: the file that holds a free proof. Keep it next to the original file.
