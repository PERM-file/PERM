# Viewer and verify

Two tools that work on anything already stored, not only files stored with PERM:

- **View** (`/view`, deep links at `/i/<id>`) reads an inscription or an Arweave item straight from the chain, checks it, shows it safely and lets you download the exact bytes.
- **Verify** (`/verify`) takes a file, and its `.ots` proof if there is one, and says whether and when it was proven or stored.

Both run entirely in the browser. PERM's server sees neither the ids you look up nor the files you check. The one exception is completing a pending proof, described below.

## Ids the viewer accepts

| Input | Read as |
| --- | --- |
| `<64 hex>i<n>` | Inscription `n` of that transaction |
| `<64 hex>` | Inscription 0 of that transaction |
| 43-character base64url | An Arweave transaction or data item |
| Any link containing one of the above | The id inside it, e.g. an ordinals.com, ordinalslite.com, arweave.net or perm.cx link |

Inscription numbers (`#12345`) are not supported: turning a number into an id needs a full ordinals index, which PERM does not run.

## How an inscription is read

1. The raw transaction is requested from mempool.space and litecoinspace.org at once; whichever chain has it answers. If neither does, BlockCypher's public Litecoin API is asked, because litecoinspace.org can fall behind the chain.
2. The transaction is hashed (double SHA-256 of the serialization without witness data) and compared with the id. Only a transaction that hashes to the requested id is used.
3. The id does not cover the witness, where the content is, so the content is proven separately. The script and its control block lead to a taproot output key (BIP 341). That key must be the one in the output this input spends, and the transaction with that output must hash to the id the input names. A changed byte gives another key: the page then shows an error, not the file. If the spent transaction can't be fetched, or its output is not taproot, the file is shown without the `[x]` mark and the page says it is unchecked.
4. Every input's tapscript (`witness[len-2]`, or `[len-3]` when an annex is present) is scanned for `OP_FALSE OP_IF "ord" … OP_ENDIF` envelopes, in input order. Envelope `n` is inscription `n`.
5. Tags are read in pairs: `1` content type, `9` content encoding, `11` delegate, `7` metaprotocol. `OP_1`–`OP_16` count as one-byte pushes, as `ord` reads them. The body is every push after the empty separator, concatenated.
6. A delegate (tag 11) is followed one level: the delegate's content is shown, and the page says so.
7. A `br` or `gzip` content encoding is undone with the browser's `DecompressionStream`. Where the browser cannot, the packed bytes are offered as a download.
8. The confirmation block, if any, comes from the same API's `/tx/<id>/status`, or from BlockCypher's answer.

The parser is covered by tests against the genesis inscription and hand-built transactions with several envelopes, split bodies, `OP_1` tags, delegates and malformed scripts (`apps/web/test/read.test.ts`).

## How an Arweave item is read

Metadata (tags, size, type, block) comes from GraphQL at turbo-gateway.com, falling back to arweave.net. The data is streamed from the gateway with progress and is capped at 100 MiB; larger items get a link to the gateway instead. When the item carries a `File-SHA-256` tag, as every PERM upload does, the downloaded bytes are hashed and compared with it.

## Showing content safely

Content on a chain can be anything, written by anyone. The viewer never runs it.

| Kind | Shown as |
| --- | --- |
| Text, JSON | Plain text at once (first 200 KB). JSON is pretty-printed. |
| Audio | A player |
| Images, SVG, video | Hidden until the visitor clicks *show*. Loaded from a `blob:` URL, so an SVG `<img>` cannot run script. |
| HTML | Hidden until *show*, then in `<iframe sandbox="" srcdoc=…>`: no scripts, forms, popups, plugins or same-origin access. The page's CSP also applies inside the frame, so it cannot load anything from outside. |
| PDF, programs, archives, anything else | Never previewed. Download only. |

Every shown item is framed and labelled *content from the chain, not from PERM*.

The [safety check](safety-check.md) runs on viewed content too. Programs, scripts, archives, active content and PDFs with code get a warning, and **download** needs a second click on them. Recovery phrases, private keys and photo locations found in public content are pointed out.

Downloads are named `<id>.<ext>` from the content type, never from anything inside the content.

`/i/<id>` pages are served with `X-Robots-Tag: noindex, nofollow`, so search engines and link previews do not index or render whatever an inscription contains.

## How verify works

The dropped file is hashed on the device (SHA-256, in chunks, with progress). A `.ots` file is recognised by its name or its magic bytes, so the file and its proof can be dropped together, in any order.

**Free proof.** The OpenTimestamps file is parsed in the browser (`apps/web/src/ots-verify.ts`): header, file digest, then the timestamp tree of operations, forks and attestations. Then:

1. The proof's digest is compared with the file's fingerprint. A proof for another file is reported as such.
2. Every Bitcoin or Litecoin attestation is checked: the operations are replayed from the digest, and the result must equal the merkle root of the block at the attested height, as reported by mempool.space or litecoinspace.org.
3. A proof that is still pending (made within the last few hours) is completed. Its calendars are asked for the rest of the path through `POST /api/upgrade`, because calendar servers send no CORS headers. The answers are grafted into the proof and checked as in step 2, and the completed proof can be saved.

The parser is strict: one known version, one hash operation, a depth limit of 256, no trailing bytes, and pending calendars must be plain `https://host` URLs. Re-serialising a parsed proof gives back the same bytes, which the tests check against the reference `hello-world.txt.ots` from opentimestamps-client.

**Arweave.** The fingerprint is searched for in the `File-SHA-256` tag through GraphQL. Matches link to the viewer.

**Inscriptions.** Bitcoin and Litecoin cannot be searched by content without an index. Instead, paste an inscription id: it is read as above and its fingerprint compared with the file's.

## What other services see

Your browser talks to mempool.space, litecoinspace.org, api.blockcypher.com (only for ids the first two don't know), turbo-gateway.com and arweave.net directly. They see your IP address and the ids or fingerprints you look up, as with any website you visit. PERM's server sees only `/api/upgrade` requests, which carry a calendar URL and a commitment hash, never the file or its fingerprint.
