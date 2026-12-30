# Changelog

Notable changes to PERM, newest first. Every pull request that changes what visitors see or what the API does adds a line here.

## 2026-12-30

* **A guide for the first visit.** Five short steps with moving ASCII pictures explain each site. It opens once by itself on the start page, and again from **how it works** below the navigation. A question next to paying and in the pocket opens it at the right step. Whether it was seen is kept in the browser only.
* **Connect wallet.** A button at the top right of every page, for Solana and Litecoin wallets. It asks for the address only: no signature, no payment.
* **Dashboard.** `perm.cx/wallet` shows the files a wallet or pocket keeps, read from the chain, the pocket's balance, every top-up, and unfinished inscriptions. The wiki's wallet page has the same pocket part next to the articles. New endpoints: `POST /api/ltc/received` on perm.cx, `GET /api/ltc/received/<address>` on the wiki.
* **Profile pictures.** Every connected wallet has a picture made from its address, the same on perm.cx and the wiki, in the header and on the dashboard. On the wiki the star came from the name before; now it always comes from the wallet, also on share cards.
* **Fewer questions.** A connected wallet is already chosen when a file is inscribed.
* **A second Litecoin explorer.** When litecoinspace.org is behind or down, balances, payments and broadcasts go through another one. Without any that is up to date, the page says so instead of showing old balances. New endpoints under `/api/ltc`.
* **The last swap stays.** The link to a swap's order is kept after a reload, with what arrived.
* **The viewer has a second Litecoin source.** New inscriptions open while litecoinspace.org is behind. The browser asks BlockCypher directly, so PERM still doesn't see what anyone views.
* **A stronger check in the viewer.** An inscription's id does not cover the file inside it. The viewer now also proves the file against the output that was spent to write it, refuses a changed one, and says so when it can't check.
* **Back to SOL.** The pocket can swap its Litecoin back to SOL, to the connected wallet or any other Solana wallet. New endpoints: `GET /api/swap/back/offer` and `POST /api/swap/back/order`.

## 2026-12-29

* **Pocket.** A small amount of Litecoin in the visitor's browser that pays for many inscriptions, opened by a Solana wallet or a backup file. Off until `POCKET` is switched on.
* **Fill it with SOL.** A Solana wallet pays a swap service, which sends Litecoin to the pocket. Off until the service's account is set. New endpoints under `/api/swap`.
* **Who keeps it.** An inscription can go to the visitor's own wallet, another address or the pocket. Money that is not needed never goes to somebody else's address.
* **Before you pay.** Inscriptions list what can and can't be taken back, above the button.
* **Fix.** An explorer's "not confirmed" was read as "known" for a transaction it had never seen, so an unfinished inscription could look finished after a reload.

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
