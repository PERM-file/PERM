# Changelog

Notable changes to PERM, newest first. Every pull request that changes what visitors see or what the API does adds a line here.

## 2026-12-22

* **Docs link.** perm.cx and the README link to the published docs.
* **Docs on GitBook.** Guides for every tool, a glossary, and FAQ and route sections generated from the code, kept current by CI. ([#16](https://github.com/PERM-file/PERM/pull/16))
* **One look for every tool.** View and verify open with the same hero as upload, each with its own headline. ([#15](https://github.com/PERM-file/PERM/pull/15))
* **View and verify.** Open any Bitcoin, Litecoin or Arweave item at `perm.cx/i/<id>`, read and checked in the browser and shown without running it. Check a file against its `.ots` proof, complete pending proofs, and find Arweave copies by fingerprint. New endpoint: `POST /api/upgrade`. ([#14](https://github.com/PERM-file/PERM/pull/14))
* **Drop zone.** The star from the logo replaces the ASCII arrow. ([#13](https://github.com/PERM-file/PERM/pull/13))
* **README and docs.** Screenshots, a diagram and a guide for each part. ([#11](https://github.com/PERM-file/PERM/pull/11), [#12](https://github.com/PERM-file/PERM/pull/12))
* **Upload progress.** Twelve people stand up, one for each twelfth of the file, with bytes, speed and time left. ([#10](https://github.com/PERM-file/PERM/pull/10))
* **Safety check.** Recovery phrases, private keys and programs are refused before anything is stored; tokens, personal data and photo locations get a warning, and hidden photo data can be removed. ([#9](https://github.com/PERM-file/PERM/pull/9))
* **Bitcoin and Litecoin inscriptions**, built in the browser and paid from the visitor's own wallet, with recovery and refunds. ([#8](https://github.com/PERM-file/PERM/pull/8))
* **Genesis.** PERM's first inscription, its own project file, on Litecoin in block 3,234,414.

## 2026-12-21

* **Arweave storage**: free for small files, paid in USDC on Base from the visitor's wallet for larger ones. ([#7](https://github.com/PERM-file/PERM/pull/7))
* **Brand kit**, the logo on the site, API rate limits and lockdown. ([#6](https://github.com/PERM-file/PERM/pull/6))
* **First release**: free proofs, live quotes for 7 routes, the upload flow, the Railway deploy and security hardening. ([#3](https://github.com/PERM-file/PERM/pull/3))
