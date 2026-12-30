# permWIKI

A reader for the whole English Wikipedia, with its images, where anyone can make an article permanent on a public blockchain and put their name under it.

This is a service of its own. It shares the look and the inscription code with the rest of the repository and nothing else.

## How it works

- **One fixed edition.** The site reads a dated package of the English Wikipedia made by [Kiwix](https://kiwix.org), about 130 GB. The server never downloads it: it looks up single articles with small range requests, from a storage bucket or from Wikimedia's download server.
- **Every article can be read.** Those that are not permanent yet say so and offer to change it.
- **Anyone can PERM an article.** The browser builds and signs the inscriptions with a one-time key, and the visitor pays the Litecoin network directly. The server never holds money or keys. People without Litecoin can pay from a [pocket](../../docs/guides/pocket.md).
- **Only the exact bytes count.** The server reads each inscription from the chain and compares its SHA-256 with the piece it should be. The first correct one gets the credit.
- **Free images only.** Files stored on the English Wikipedia itself are mostly non-free (logos, covers, film stills). They are left out, together with their caption.

## What is on the chain

An article is one file, cut into pieces of 388,000 bytes. Each piece is one inscription of type `application/x-permwiki`. The file is described in [`shared/format.ts`](shared/format.ts):

| Part | Size | Content |
|---|---|---|
| mark | 10 bytes | `permwiki1` and a line feed |
| length | 4 bytes, big endian | size of the text part |
| text | as given | gzip of a JSON object: `title`, `page`, `revision`, `edition`, `source`, `license`, `lead`, `contents`, `html`, `images` |
| images | sizes in `images` | the image files, one after another |

In `html`, `<img data-i="0">` is the first image, and links to other articles start with `/wiki/`.

The inscription's metadata (tag 5, CBOR) says what it is: `app` (`permwiki`), `edition`, `page`, `piece`, `of` and, unless the maker is anonymous, `by`. So the whole library, with everyone's names, can be rebuilt from the chain alone.

## Run it

```bash
pnpm install
pnpm --filter @perm/wiki build
node apps/wiki/dist/server.js   # http://localhost:8788
```

For the web part with live reload: `pnpm --filter @perm/wiki dev`, next to the running server.

| Variable | Meaning |
|---|---|
| `SEARCH_ENGINES` | `on` lets search engines list the site and puts its address on the cards people can share. Off by default. |
| `PAYMENTS` | `on` lets visitors pay. Off by default: everything can be read and chosen, nothing can be paid. |
| `PACKAGE` | Address or path of the package, if not Wikimedia's server. It must be the same file as in `edition/edition.json`. |
| `DATA_DIR` | Folder for the ledger and the stored articles. On Railway this is the attached volume, wherever it is mounted. Back it up. |
| `PERM_ADDRESSES` | Litecoin addresses of the project, separated by commas. Only inscriptions sent there may carry the name PERM. |
| `SPONSOR_ADDRESS` | A Litecoin taproot address that keeps inscriptions for people who only want to sponsor. It must not be one of `PERM_ADDRESSES`, or sponsors would lose their name. Without it, that choice is not shown. |
| `SIDESHIFT_ACCOUNT`, `SIDESHIFT_KEY`, `SOLANA_RPC` | Offer to fill the pocket with SOL. The same as on the main site, see [self-hosting](../../docs/self-hosting.md). |
| `HIDDEN_NAMES` | Names the site shows as anonymous, separated by commas. |
| `LITECOIN_API` | An explorer with the mempool.space API, if not litecoinspace.org. |
| `LITECOIN_FALLBACK` | A second explorer, with the Blockbook API, for when the first is behind or down. See [self-hosting](../../docs/self-hosting.md). |
| `PORT`, `HOST`, `TRUSTED_PROXIES` | As in the main app. |

### On Railway

1. New service from this repository. Set `RAILWAY_DOCKERFILE_PATH` to `apps/wiki/Dockerfile`.
2. Attach a volume mounted at `/data`. 1 GB is plenty to start.
3. Set `/api/health` as the healthcheck path.
4. Run a single replica: the ledger is one file.

Requests are limited per visitor, and articles reserved but not yet paid for use at most 400 MB of the volume. An article that becomes permanent no longer counts towards the visitor's limit.

One payment holds up to 100 articles or 100 pieces. An order may have up to 1,000 articles or 2,000 pieces: above one payment it is written in rounds, which the visitor's browser pays from their pocket one after the other. Each round is a payment like any other, so only one round's money is on its way at a time and the rest stays in the pocket. Closing the page, a lost transaction or a pause never loses or repeats a round. The server knows nothing about orders, only about reservations and pieces. The code is in [`web/src/order.ts`](web/src/order.ts).

### When an order can't go on

The page says what happened, where the money is and what to do. It also shows a code, and the server logs the same code as one line of JSON, without addresses or names: `{"trouble":"FEE","step":"api/ltc/tx","answer":"…"}`. The codes are in [`shared/trouble.ts`](shared/trouble.ts).

| Code | Meaning | What to do |
| --- | --- | --- |
| `EXPLORER` | The explorer behind `LITECOIN_API` does not answer. | Wait, or set another one. Orders go on by themselves. |
| `FEE` | Fees rose after the visitor paid. | They can wait, or take back what is not written. |
| `REFUSED`, `SPENT` | The network refused a transaction. | Read `answer`, and ask the visitor for the details the page lets them copy. |
| `FULL` | Unpaid orders fill their share of the volume. | Wait half an hour. If it happens often, raise `UNPAID_BYTES` and the volume. |
| `OFFLINE`, `BUSY`, `TAKEN`, `MISMATCH`, `OTHER` | Only shown on the visitor's page, or passing by itself. | Nothing on the server. |

Before anything is written the visitor can take back everything. After that they can stop, keep what is written and take back the rest.

Wikimedia removes old packages after some months, so copy the package to a bucket that answers range requests before the launch, and point `PACKAGE` to it.

## A new edition

```bash
python3 apps/wiki/scripts/prepare.py <package url> <enwiki-latest-image.sql.gz> <work folder>
cd apps/wiki && npx tsx scripts/topics.ts
```

The first command reads the package's directory (about 2.4 GB) and writes the small index in `edition/`. The second looks up the articles listed in `edition/topics.txt`.

Article text is available under [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/). permWIKI is independent and not affiliated with or endorsed by the Wikimedia Foundation.
