/** Builds a small package in the ZIM format, uncompressed, for the tests. */
export interface TestEntry {
  path: string;
  mime?: string;
  body?: string | Buffer;
  /** Path of the entry this one leads to. */
  redirect?: string;
}

export function makePackage(entries: TestEntry[]): Buffer {
  const all = [...entries].sort((a, b) => Buffer.compare(Buffer.from(a.path), Buffer.from(b.path)));
  const mimes = [...new Set(all.flatMap((e) => (e.mime ? [e.mime] : [])))];
  const mimeList = Buffer.from(`${mimes.join('\0')}\0\0`);
  const blobs = all.filter((e) => e.redirect === undefined);

  const dir = all.map((e) => {
    const redirect = e.redirect !== undefined;
    const head = Buffer.alloc(redirect ? 12 : 16);
    head.writeUInt16LE(redirect ? 0xffff : mimes.indexOf(e.mime!), 0);
    head.write('C', 3);
    if (redirect) head.writeUInt32LE(all.findIndex((x) => x.path === e.redirect), 8);
    else head.writeUInt32LE(blobs.indexOf(e), 12);
    return Buffer.concat([head, Buffer.from(`${e.path}\0\0`)]);
  });

  const bodies = blobs.map((e) => Buffer.from(e.body ?? ''));
  const offsets = Buffer.alloc((bodies.length + 1) * 4);
  let at = offsets.length;
  bodies.forEach((b, i) => {
    offsets.writeUInt32LE(at, i * 4);
    at += b.length;
  });
  offsets.writeUInt32LE(at, bodies.length * 4);
  const cluster = Buffer.concat([Buffer.from([1]), offsets, ...bodies]);

  const mimeAt = 80;
  const dirAt = mimeAt + mimeList.length;
  const pathsAt = dirAt + dir.reduce((n, d) => n + d.length, 0);
  const clustersAt = pathsAt + all.length * 8;
  const clusterAt = clustersAt + 8;
  const end = clusterAt + cluster.length;

  const head = Buffer.alloc(80);
  head.writeUInt32LE(72173914, 0);
  head.writeUInt32LE(all.length, 24);
  head.writeUInt32LE(1, 28);
  const long = (n: number, offset: number) => head.writeBigUInt64LE(BigInt(n), offset);
  long(pathsAt, 32);
  long(clustersAt, 48);
  long(mimeAt, 56);
  long(end, 72);
  const paths = Buffer.alloc(all.length * 8);
  let entryAt = dirAt;
  dir.forEach((d, i) => {
    paths.writeBigUInt64LE(BigInt(entryAt), i * 8);
    entryAt += d.length;
  });
  const clusters = Buffer.alloc(8);
  clusters.writeBigUInt64LE(BigInt(clusterAt));
  // Readers may ask for a little more than the last entry: leave room.
  return Buffer.concat([head, mimeList, ...dir, paths, clusters, cluster, Buffer.alloc(4096)]);
}

export const sourceOf = (file: Buffer) => ({
  size: file.length,
  read: async (offset: number, length: number) => file.subarray(offset, offset + length),
});

const PNG = Buffer.from('89504e470d0a1a0a', 'hex');

const FOX = `<!doctype html><html><head><title>Red fox</title><script>var RLCONF={"wgCurRevisionId":42}</script></head><body><div class="mw-parser-output"><section id="mwAQ">
<p id="mwAg">The <b>red fox</b> is the largest of the true foxes, and one of the most widely distributed animals.<sup class="reference"><a href="#note">[1]</a></sup></p>
<script>alert(1)</script><style>p{}</style><p onclick="alert(2)" style="text-align:center;position:fixed">See <a href="Gray_wolf#Diet" title="Wolf">wolves</a>, <a href="./Dog">dogs</a>, <a href="https://example.org/x">a site</a> and <a href="javascript:alert(3)">this</a>.</p>
<figure><img src="_assets_/ab/Fox.png" width="220" height="150" alt="a fox"><figcaption>A fox</figcaption></figure>
<figure><img src="_assets_/ab/Logo.png" width="220" height="150"><figcaption>A film logo</figcaption></figure>
<p style="display:none">hidden</p><custom-tag>kept text</custom-tag></section>
<section><h2 id="Diet">Diet</h2><p>Mice.</p><h3>In winter</h3></section></div></body></html>`;

const page = (text: string) => `<div class="mw-parser-output"><p>${text}</p></div>`;

export const PACKAGE = makePackage([
  { path: 'Red_fox', mime: 'text/html', body: FOX },
  { path: 'Vulpes_vulpes', redirect: 'Red_fox' },
  { path: 'Gray_wolf', mime: 'text/html', body: page('The wolf is a large canine native to Eurasia and North America, and more words.') },
  { path: 'Dog', mime: 'text/html', body: page('The dog is a domesticated descendant of the wolf, and it likes long walks a lot.') },
  { path: 'Category:Foxes', mime: 'text/html', body: page('not an article') },
  { path: '_assets_/ab/Fox.png', mime: 'image/png', body: Buffer.concat([PNG, Buffer.alloc(900_000, 7)]) },
  { path: '_assets_/ab/Logo.png', mime: 'image/png', body: PNG },
  ...Array.from({ length: 2_000 }, (_, i) => ({
    path: `Number_${String(i).padStart(4, '0')}`,
    mime: 'text/html',
    body: page(`number ${i}`),
  })),
]);
