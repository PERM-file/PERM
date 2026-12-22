# Safety check

Before any way to store a file is offered, the browser checks it ([`apps/web/src/preflight.ts`](https://github.com/PERM-file/PERM/blob/main/apps/web/src/preflight.ts), tests in [`apps/web/test/preflight.test.ts`](https://github.com/PERM-file/PERM/blob/main/apps/web/test/preflight.test.ts)). Nothing about the file is sent anywhere for this. Files up to 16 MiB are read in full; for larger ones, the first and last 8 MiB.

| Finding | Result |
| --- | --- |
| A wallet recovery phrase (valid BIP-39 checksum, 12 to 24 words) | Storing is not offered |
| A private key: WIF, BIP-32 extended private key or PEM (checksums verified where the format has one) | Storing is not offered |
| A Windows, Linux or Mac program | Storing is not offered |
| A 64-character hex code labelled as a private or secret key | Warning |
| API tokens (AWS, GitHub, Stripe, Slack, Google, AI services) | Warning |
| Email addresses, `+` phone numbers, IBANs (mod-97 verified) | Warning, with counts |
| Scripts and installers, archives PERM cannot look into, HTML or SVG with scripts, PDFs with JavaScript or launch actions | Warning |
| A GPS position in JPEG, PNG or WebP metadata | Warning, with "remove hidden data" |
| Other image metadata (camera, dates, comments) | Note, with "remove hidden data" |

Warnings need one confirmation. The free proof is always offered: it publishes only the fingerprint. "Remove hidden data" makes a copy without the metadata segments and stores that instead; the picture data is copied unchanged and colour profiles stay.

The check runs in the visitor's browser, and the code is open: it prevents mistakes, it cannot stop anyone who builds their own client.
