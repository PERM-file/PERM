# Contributing

<!-- generated:contributing -->
Thanks for helping. PERM puts files where they can never be deleted, so changes are held to a simple standard: they must be correct, verifiable and easy to review.

## Setup

Requires Node 22+ and pnpm 10.

```bash
pnpm install
```

```bash
pnpm dev
```

The studio runs at http://localhost:5173 and the API at http://localhost:8787/api. To try storage and inscriptions locally, run `ARWEAVE_STORAGE=on INSCRIPTIONS=on pnpm dev`.

## Before you open a pull request

Run the same checks as CI:

```bash
pnpm typecheck && pnpm test && pnpm build
```

If your change affects what visitors see or what the API does, update its guide in `docs/`, add a line to `docs/project/changelog.md`, and refresh the generated sections:

```bash
pnpm docs:update
```

`docs/` is published as PERM's GitBook. See [maintaining the docs](https://github.com/PERM-file/PERM/blob/main/docs/project/docs.md).

The `check` and `docker` jobs must pass before anything can merge into `main`, and every review thread must be resolved.

## Guidelines

- **Keep the file on the visitor's device.** The API may receive facts about a file (size, type, hash), never the file itself. Signing, payment and upload happen in the browser.
- **Never take custody.** No stored keys, no standing wallet approvals, no fee added on top of what the network charges.
- **Test anything that touches bytes or money.** Sizes, hashes, signatures and amounts need tests that compare against a reference: a node on regtest, a reference implementation, or on-chain constants.
- **Never publish from a test.** Tests and scripts must not reach mainnet or a real upload service. Stub or intercept every outside request.
- **Write for people who have never used a wallet.** Interface text is short, plain and lowercase, like the rest of the studio. Explain consequences, not jargon.
- **Keep the dependency list short.** Prefer the audited `@noble` and `@scure` libraries for cryptography, and explain any new dependency in the pull request.
- **One change per pull request**, with a description of what changed, why, and how it was tested.

## Code of conduct

Everyone taking part follows the [code of conduct](https://github.com/PERM-file/PERM/blob/main/CODE_OF_CONDUCT.md).

## Reporting security issues

Please don't open a public issue. Use private reporting as described in [SECURITY.md](https://github.com/PERM-file/PERM/blob/main/SECURITY.md).

## License

By contributing, you agree that your contributions are licensed under the [MIT License](https://github.com/PERM-file/PERM/blob/main/LICENSE).
<!-- /generated:contributing -->
