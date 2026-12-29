# Welcome to PERM

![The PERM studio: drop a file, choose how to keep it, done forever](screenshots/hero-day.png)

**PERM makes any file permanent on public blockchains, where nobody can delete it.**

Drop a file at [perm.cx](https://perm.cx) and PERM shows every way to keep it, priced side by side. Get a free proof that the file existed today, or store the file itself on Arweave, Bitcoin or Litecoin. You pay each network directly, from your own wallet. PERM routes the job and adds no fee.

Everything that matters happens in your browser: the file is read, checked and signed there. It never passes through PERM's server.

## Three tools

| Tool | What it does | Start here |
| --- | --- | --- |
| **Upload** | A free proof, or permanent storage on Arweave, Bitcoin or Litecoin | [Quick start](guides/quick-start.md) |
| **View** | Open any inscription or Arweave file by its id, read straight from the chain | [View anything on chain](guides/view.md) |
| **Verify** | Check a file against its proof or its permanent copy | [Verify a file](guides/verify.md) |

## Find your way

* **New to PERM?** Start with the [quick start](guides/quick-start.md), then [choosing a route](guides/choosing-a-route.md).
* **Want to know how it works?** The *How it works* pages explain each route in enough detail to review it: [Arweave storage](arweave.md), [inscriptions](inscriptions.md), [free proofs](proofs.md), the [viewer](viewer.md), the [safety check](safety-check.md), [pricing](pricing.md) and the [security model](security-model.md).
* **Building on PERM or running your own?** See the [API](api.md), [self-hosting](self-hosting.md) and [contributing](project/contributing.md).
* **Have a question?** Try the [FAQ](guides/faq.md) and the [glossary](guides/glossary.md).

## Principles

<!-- generated:principles -->
- **Open.** MIT-licensed, built in public, and runnable by anyone with one Docker image and no database.
- **Non-custodial.** Keys are made in the browser and never sent anywhere. Bitcoin and Litecoin wallets are asked for an address and one payment, nothing more.
- **No middleman fee.** You pay each network directly. PERM routes the job and adds nothing on top.
- **Verified, not assumed.** Stored files are read back and hashed. Transaction sizes are frozen from Bitcoin Core and Litecoin Core on regtest, ANS-104 items are checked against the reference implementation, and payment hashes against the USDC contract's on-chain constants.
- **Plain language.** Built for people who have never used a wallet, without hiding anything from those who have.
<!-- /generated:principles -->

## Links

* Studio: [perm.cx](https://perm.cx)
* Docs: [perm-2.gitbook.io/perm-docs](https://perm-2.gitbook.io/perm-docs)
* Source code: [github.com/PERM-file/PERM](https://github.com/PERM-file/PERM) (MIT)
* Updates: [@perm\_file on X](https://x.com/perm_file)
