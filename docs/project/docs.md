# Maintaining these docs

These docs live in [`docs/`](https://github.com/PERM-file/PERM/tree/main/docs) in the repository, and are published to GitBook by Git Sync. The repository is the only source: change the docs through pull requests, never in the GitBook editor.

[`gitbook-docs.yaml`](https://github.com/PERM-file/PERM/blob/main/gitbook-docs.yaml) at the repository root maps the GitBook site to `docs/`, and `docs/.gitbook.yaml` names its README and SUMMARY.

GitBook syncs with the `gitbook` branch, because `main` is protected and GitBook cannot push to it. A workflow ([`gitbook-branch.yml`](https://github.com/PERM-file/PERM/blob/main/.github/workflows/gitbook-branch.yml)) sets `gitbook` to `main` after every merge, so the published docs follow `main` within a minute or two. Anything committed to `gitbook` directly is overwritten on the next merge.

## How they stay up to date

Some sections are generated from the code and the repository's own files, between `<!-- generated:<name> -->` markers:

| Section | Source |
| --- | --- |
| FAQ | the studio's questions in `apps/web/src/faq.tsx` |
| Routes table | the route catalog in `packages/core/src/routes/catalog.ts` |
| Principles, roadmap | the README |
| Contributing, security policy, code of conduct | `CONTRIBUTING.md`, `SECURITY.md`, `CODE_OF_CONDUCT.md` |

A test in [`apps/web/test/docs.test.ts`](https://github.com/PERM-file/PERM/blob/main/apps/web/test/docs.test.ts) runs in CI and fails while any of them is stale. To refresh them:

```bash
pnpm docs:update
```

The same test fails when:

* a page in `docs/` is missing from `SUMMARY.md`, the GitBook navigation;
* a relative link or image points to a file that does not exist;
* a link leaves `docs/`. GitBook publishes only this folder, so link to files elsewhere in the repository with their full GitHub address.

## When you change PERM

* **New feature:** add or update its guide in `docs/guides/`, its technical page, and a line in the [changelog](changelog.md).
* **New page:** add it to `SUMMARY.md`.
* **Screenshots:** keep them in `docs/screenshots/`, 900 px wide at 2× scale.

## Writing style

Plain words for people who have never used a wallet, without hiding detail from those who have. Name buttons exactly as the studio shows them, in **bold**. Use standard Markdown that reads well on both GitHub and GitBook: no GitBook-only blocks.
