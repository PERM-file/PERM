/**
 * Keeps docs/ (published as the GitBook) in step with the code.
 *
 * Sections between `<!-- generated:<name> -->` and `<!-- /generated:<name> -->`
 * are rebuilt from their source: the FAQ from the site's own questions, the
 * routes table from the core catalog, and some README sections and root files.
 * The routes table in the README is generated the same way.
 * CI fails while any of them is stale. To refresh them:
 *
 *   pnpm docs:update
 *
 * It also checks what GitBook needs: every page is in SUMMARY.md, every
 * relative link and image resolves, and nothing links outside docs/.
 */
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { ROUTES } from '@perm/core';
import { QUESTIONS } from '../src/faq';
import { X402_MAX_BYTES } from '../src/x402';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const DOCS = join(ROOT, 'docs');
const REPO = 'https://github.com/PERM-file/PERM/blob/main';
const UPDATE = process.env.UPDATE_DOCS === '1';

const read = (p: string) => readFileSync(join(ROOT, p), 'utf8');

// --- Sources ---------------------------------------------------------------------

/** The studio writes in lowercase; the docs use normal capitals. */
export function sentenceCase(text: string): string {
  const words: Record<string, string> = {
    perm: 'PERM',
    i: 'I',
    bitcoin: 'Bitcoin',
    litecoin: 'Litecoin',
    arweave: 'Arweave',
    ip: 'IP',
    pdfs: 'PDFs',
    ots: 'OTS',
  };
  return text
    .replace(/(?<![.\w])([a-z]+)\b(?![.\w-]*\.(?:org|net|space|com|cx)\b)/g, (w) => words[w] ?? w)
    .replace(/(^|[.!?]\s+)([a-z])/g, (_, pre: string, c: string) => pre + c.toUpperCase());
}

const faq = () =>
  QUESTIONS.map(({ q, a }) => {
    // The studio's answers speak from perm.cx itself.
    const answer = sentenceCase(a).replace('the bottom of this page', 'the bottom of perm.cx');
    return `<details>\n\n<summary>${sentenceCase(q)}</summary>\n\n${answer}\n\n</details>`;
  }).join('\n\n');

const GRADE = (g: string) => g.replace('-', '−');
const size = (bytes: number) =>
  bytes >= 1_000_000 ? `${bytes / 1_000_000} MB` : `${Math.round(bytes / 1000)} KB`;

function routes(): string {
  const rows = Object.values(ROUTES).map((r) => {
    const max = !r.storesFile
      ? 'any size (fingerprint only)'
      : r.maxBytes === null
        ? `${X402_MAX_BYTES / 1024 / 1024} MiB in the studio`
        : size(r.maxBytes);
    const status = r.phase <= 1 ? 'live' : 'quotes only';
    return `| ${r.name} | ${GRADE(r.grade)} | ${max} | ${status} | ${r.dependsOn} |`;
  });
  return ['| Route | Grade | Max per item | Status | Permanence depends on |', '| --- | --- | --- | --- | --- |', ...rows].join('\n');
}

/** A `## Heading` section of a markdown file, without its heading. */
function section(file: string, heading: string): string {
  const text = read(file);
  const start = text.indexOf(`\n## ${heading}\n`);
  if (start < 0) throw new Error(`${file} has no "## ${heading}" section`);
  const body = text.slice(start + heading.length + 5);
  const end = body.search(/\n## /);
  return (end < 0 ? body : body.slice(0, end)).trim();
}

/** A whole root file for docs/, minus its title, with links pointed at GitHub. */
function rootFile(file: string): string {
  return read(file)
    .replace(/^# .*\n+/, '')
    .replace(/\]\((?!https?:|#|mailto:)([^)]+)\)/g, (_, p: string) => `](${REPO}/${p.replace(/^\.\//, '')})`)
    // On GitBook, "this repository" needs a name.
    .replace(/\bthis repository\b/g, '[the PERM repository](https://github.com/PERM-file/PERM)')
    .trim();
}

const SOURCES: Record<string, () => string> = {
  faq,
  routes,
  principles: () => section('README.md', 'Principles'),
  roadmap: () => section('README.md', 'Roadmap'),
  contributing: () => rootFile('CONTRIBUTING.md'),
  security: () => rootFile('SECURITY.md'),
  conduct: () => rootFile('CODE_OF_CONDUCT.md'),
};

// --- Files -----------------------------------------------------------------------

function markdownFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) return name.startsWith('.') ? [] : markdownFiles(p);
    return name.endsWith('.md') ? [p] : [];
  });
}

const BLOCK = /<!-- generated:([a-z-]+) -->\n(?:[\s\S]*?\n)?<!-- \/generated:\1 -->/g;

function regenerate(text: string): string {
  return text.replace(BLOCK, (_, name: string) => {
    const source = SOURCES[name];
    if (!source) throw new Error(`unknown generated section "${name}"`);
    return `<!-- generated:${name} -->\n${source()}\n<!-- /generated:${name} -->`;
  });
}

// Code blocks and inline code can hold link-like text that is not a link.
const prose = (text: string) => text.replace(/```[\s\S]*?```/g, '').replace(/`[^`\n]*`/g, '');

function links(text: string): string[] {
  const md = [...prose(text).matchAll(/!?\[[^\]]*\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g)].map((m) => m[1]!);
  const html = [...prose(text).matchAll(/\b(?:src|href|srcset)="([^"]+)"/g)].map((m) => m[1]!);
  return [...md, ...html];
}

// --- Tests -----------------------------------------------------------------------

const files = markdownFiles(DOCS).concat(join(ROOT, 'README.md'));
const docs = markdownFiles(DOCS);

describe('docs', () => {
  it.each(files.map((f) => [relative(ROOT, f), f]))('%s is up to date with its sources', (_, file) => {
    const text = readFileSync(file, 'utf8');
    const fresh = regenerate(text);
    if (UPDATE && fresh !== text) writeFileSync(file, fresh);
    else expect(fresh, 'run `pnpm docs:update`').toBe(text);
  });

  it('pairs every generated marker', () => {
    for (const file of files) {
      const text = readFileSync(file, 'utf8');
      const opened = [...text.matchAll(/<!-- generated:([a-z-]+) -->/g)].length;
      const blocks = [...text.matchAll(BLOCK)].length;
      expect(blocks, `${relative(ROOT, file)} has an unmatched generated marker`).toBe(opened);
    }
  });

  it('lists every page in SUMMARY.md, and nothing that is missing', () => {
    const summary = readFileSync(join(DOCS, 'SUMMARY.md'), 'utf8');
    const listed = new Set(links(summary).map((l) => l.split('#')[0]!));
    for (const page of listed) expect(existsSync(join(DOCS, page)), `SUMMARY.md lists ${page}`).toBe(true);
    const pages = docs.map((f) => relative(DOCS, f)).filter((p) => p !== 'SUMMARY.md');
    for (const page of pages) expect(listed.has(page), `${page} is not in SUMMARY.md`).toBe(true);
  });

  it.each(docs.map((f) => [relative(ROOT, f), f]))('%s links only inside docs/, to files that exist', (_, file) => {
    for (const link of links(readFileSync(file, 'utf8'))) {
      if (/^(https?:|mailto:|#)/.test(link)) continue;
      const target = resolve(dirname(file), decodeURIComponent(link.split('#')[0]!));
      expect(target.startsWith(DOCS + '/') || target === DOCS, `${link} leaves docs/: link to ${REPO}/… instead`).toBe(true);
      expect(existsSync(target), `${link} does not exist`).toBe(true);
    }
  });

  it('README links resolve', () => {
    for (const link of links(read('README.md'))) {
      if (/^(https?:|mailto:|#)/.test(link)) continue;
      expect(existsSync(join(ROOT, link.split('#')[0]!)), `README.md: ${link}`).toBe(true);
    }
  });

  it('writes studio text in normal capitals', () => {
    expect(sentenceCase('is perm safe? i think so. see arweave.net and bitcoin, and keep the .ots file.')).toBe(
      'Is PERM safe? I think so. See arweave.net and Bitcoin, and keep the .ots file.',
    );
  });
});
