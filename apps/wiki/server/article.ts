import { createHash } from 'node:crypto';
import { gunzipSync, gzipSync } from 'node:zlib';
import { load, type Cheerio, type CheerioAPI } from 'cheerio';
import type { AnyNode, Element } from 'domhandler';
import { HEAD_BYTES, MAGIC, PIECE_BYTES, splitFile, wikiPath, type ArticleImage, type ArticleText, type Heading } from '../shared/format';
import type { Zim } from './zim';

/** Turns a page of the package into the article this site shows and stores. */

export interface Page {
  text: ArticleText;
  /** Path in the package for each image. */
  imagePaths: string[];
  /** Number of the picture that stands for the article in lists. */
  thumb: number | null;
}

const REMOVE = [
  'style, script, meta, link, audio, video, iframe, object, form, input, button, noscript, template',
  '.mw-empty-elt, .navbox, .noprint, .taxobox-edit-taxonomy, .metadata, .sistersitebox, .portalbox',
  '.mw-editsection, .ext-phonos, .mwe-math-mathml-a11y, annotation, .mw-tmh-player, .listen',
].join(', ');

/** Elements outside this list are replaced by their content. */
const TAGS = new Set(
  (
    'a abbr b bdi bdo big blockquote br caption center cite code col colgroup dd del dfn div dl dt em figcaption figure ' +
    'h2 h3 h4 h5 h6 hr i img ins kbd li mark ol p pre q rp rt ruby s samp section small span strong sub sup table tbody ' +
    'td tfoot th thead time tr tt u ul var wbr'
  ).split(' '),
);
const ATTRIBUTES = new Set('title id class colspan rowspan scope start dir lang'.split(' '));

const MAX_IMAGE_BYTES = 4_000_000;

export class NotAnArticle extends Error {}

export async function buildPage(
  zim: Zim,
  page: string,
  title: string,
  source: string,
  edition: string,
  isLocal: (name: string) => boolean,
  /** Look at every image, as the stored file needs. Skipped when somebody only wants to read. */
  complete = true,
): Promise<Page> {
  const $ = load(source);
  const body = $('.mw-parser-output').first();
  if (!body.length) throw new NotAnArticle('this page is not an article');
  body.find(REMOVE).remove();
  body
    .find('*')
    .addBack()
    .contents()
    .filter((_, n) => n.type === 'comment')
    .remove();

  const { images, paths } = await takeImages($, body, zim, page, isLocal, complete);
  clean($, body, page);

  const lead = firstWords($, body);
  const contents: Heading[] = [];
  body.find('h2, h3').each((_, h) => {
    const text = $(h).text().replace(/\s+/g, ' ').trim();
    const id = $(h).attr('id') || text.replaceAll(' ', '_');
    $(h).attr('id', id);
    contents.push([h.tagName === 'h2' ? 2 : 3, text, id]);
  });

  const revision = Number(/"wgCurRevisionId":(\d+)/.exec(source)?.[1] ?? 0);
  const thumb = images.findIndex((im) => im.w >= 120 && im.h >= 80 && !/\.svg/i.test(im.name) && im.mime !== 'image/svg+xml');
  return {
    text: {
      title: title.replaceAll('_', ' '),
      page,
      revision,
      edition,
      source: `https://en.wikipedia.org/w/index.php?title=${encodeURIComponent(page)}${revision ? `&oldid=${revision}` : ''}`,
      license: 'https://creativecommons.org/licenses/by-sa/4.0/',
      lead,
      contents,
      html: (body.html() ?? '').replace(/\n{2,}/g, '\n').trim(),
      images,
    },
    imagePaths: paths,
    thumb: thumb < 0 ? null : thumb,
  };
}

/** Replace each image by a numbered placeholder, and leave out what may not be stored. */
async function takeImages($: CheerioAPI, body: Cheerio<Element>, zim: Zim, page: string, isLocal: (name: string) => boolean, complete: boolean) {
  const images: ArticleImage[] = [];
  const paths: string[] = [];
  const numbers = new Map<string, number>();

  const all = body.find('img').toArray();
  const found = await Promise.all(
    all.map(async (el) => {
      const path = inPackage($(el).attr('src') ?? '', page)?.path;
      if (path && !complete) return { path, mime: 'image/*', size: 0 };
      const entry = path ? await zim.find(path).then((e) => e && zim.resolve(e)) : null;
      if (!path || !entry) return null;
      const bytes = await zim.read(entry);
      return bytes.length <= MAX_IMAGE_BYTES ? { path, mime: imageType(bytes, entry.mime), size: bytes.length } : null;
    }),
  );

  all.forEach((el, i) => {
    const img = $(el);
    const file = found[i];
    const w = Math.round(Number(img.attr('width')) || 0);
    const h = Math.round(Number(img.attr('height')) || 0);
    const name = decode(file?.path.split('/').at(-1) ?? '');
    if (file && isLocal(name)) {
      // Its caption makes no sense without it.
      const frame = img.closest('figure, li.gallerybox, .tsingle, .thumb');
      (frame.length ? frame : img).remove();
      return;
    }
    if (!file || !file.mime || name.includes('OOjs') || w < 16 || h < 1) {
      img.remove();
      return;
    }
    let n = numbers.get(file.path);
    if (n === undefined) {
      n = images.length;
      numbers.set(file.path, n);
      images.push({ w, h, name, mime: file.mime, size: file.size });
      paths.push(file.path);
    }
    const math = img.hasClass('mwe-math-fallback-image-inline') || img.hasClass('mwe-math-fallback-image-display');
    const align = math ? /vertical-align:\s*[-\w.]+/.exec(img.attr('style') ?? '')?.[0] : undefined;
    const alt = img.attr('alt') ?? '';
    el.attribs = { 'data-i': String(n), alt, width: String(w), height: String(h) };
    if (math) el.attribs.class = 'math';
    if (align) el.attribs.style = align;
  });
  return { images, paths };
}

/** The type by content; empty when it is not an image browsers show. */
function imageType(b: Buffer, declared: string): string {
  if (b.subarray(0, 4).toString('latin1') === 'RIFF' && b.subarray(8, 12).toString('latin1') === 'WEBP') return 'image/webp';
  if (b.subarray(1, 4).toString('latin1') === 'PNG') return 'image/png';
  if (b[0] === 0xff && b[1] === 0xd8) return 'image/jpeg';
  if (b.subarray(0, 3).toString('latin1') === 'GIF') return 'image/gif';
  if (declared.startsWith('image/svg') || /^\s*<(\?xml|svg)/.test(b.subarray(0, 100).toString('utf8'))) return 'image/svg+xml';
  return '';
}

function clean($: CheerioAPI, body: Cheerio<Element>, page: string) {
  body.find('*').each((_, el) => {
    if (el.tagName === 'img') return;
    const style = el.attribs.style ?? '';
    if (/display:\s*none/.test(style)) {
      $(el).remove();
      return;
    }
    const classes = el.attribs.class ?? '';
    const href = el.attribs.href;
    const kept = Object.entries(el.attribs).filter(([k]) => ATTRIBUTES.has(k));
    el.attribs = Object.fromEntries(kept);
    // Ids the page generator gave to every element.
    if (/^mw[\w-]{1,5}$/.test(el.attribs.id ?? '')) delete el.attribs.id;
    const keepStyle = usefulStyle(style, classes);
    if (keepStyle) el.attribs.style = keepStyle;
    if (el.tagName === 'a') link($, el, href, page);
  });
  // Children first, so nothing inside a replaced element is missed.
  for (const el of body.find('*').toArray().reverse()) {
    const bare = el.tagName === 'span' && Object.keys(el.attribs).length === 0;
    if (bare || !TAGS.has(el.tagName)) $(el).replaceWith($(el).contents() as Cheerio<AnyNode>);
  }
}

function link($: CheerioAPI, el: Element, href: string | undefined, page: string) {
  if (href?.startsWith('#')) {
    el.attribs.href = href;
    return;
  }
  if (href && /^(https?:)?\/\//.test(href)) {
    el.attribs.href = href;
    el.attribs.class = 'ext';
    return;
  }
  const target = href ? inPackage(href, page) : null;
  if (!target || !target.path || target.path.startsWith('_')) {
    $(el).replaceWith($(el).contents() as Cheerio<AnyNode>);
    return;
  }
  el.attribs = { href: wikiPath(target.path) + target.hash };
}

/** The few inline styles the layout needs. */
function usefulStyle(style: string, classes: string): string {
  const keep = [/text-align:\s*(center|right|left)/.exec(style)?.[0]];
  if (/tsingle|multiimageinner/.test(classes)) keep.push(/(max-)?width:\s*\d+px/.exec(style)?.[0]);
  if (/legend-color/.test(classes)) keep.push(/background(-color)?:\s*[#\w]+/.exec(style)?.[0]);
  return keep.filter(Boolean).join(';');
}

/** Resolve a relative address the way a browser on that page would. */
function inPackage(href: string, page: string): { path: string; hash: string } | null {
  try {
    const url = new URL(href, `http://package/${page.split('/').map(encodeURIComponent).join('/')}`);
    if (url.host !== 'package') return null;
    return { path: decodeURIComponent(url.pathname.slice(1)), hash: url.hash };
  } catch {
    return null;
  }
}

function decode(name: string): string {
  try {
    return decodeURIComponent(name);
  } catch {
    return name;
  }
}

function firstWords($: CheerioAPI, body: Cheerio<Element>): string {
  const first = body.children('section').first();
  for (const p of (first.length ? first : body).find('p').toArray()) {
    if ($(p).closest('table, figure').length) continue;
    const text = $(p)
      .text()
      .replace(/\[[\w ]+\]/g, '')
      // How the word is pronounced.
      .replace(/\s*\([^()]*[/ˈː][^()]*\)/, '')
      .replace(/\s+/g, ' ')
      .replace(/ ([,.;)])/g, '$1')
      .trim();
    if (text.length > 60) return text.length > 330 ? `${text.slice(0, text.lastIndexOf(' ', 330))}…` : text;
  }
  return '';
}

/** The article as it goes on chain. */
export async function storedFile(zim: Zim, page: Page): Promise<Buffer> {
  const text = gzipSync(JSON.stringify(page.text), { level: 9 });
  const head = Buffer.alloc(HEAD_BYTES);
  head.write(MAGIC);
  head.writeUInt32BE(text.length, MAGIC.length);
  const images = await Promise.all(
    page.imagePaths.map(async (path) => {
      const found = await zim.find(path);
      const entry = found && (await zim.resolve(found));
      if (!entry) throw new Error(`image missing: ${path}`);
      return zim.read(entry);
    }),
  );
  return Buffer.concat([head, text, ...images]);
}

export const sha256 = (data: Uint8Array) => createHash('sha256').update(data).digest('hex');

export function pieces(file: Buffer): Buffer[] {
  const out: Buffer[] = [];
  for (let at = 0; at < file.length; at += PIECE_BYTES) out.push(file.subarray(at, at + PIECE_BYTES));
  return out;
}

export function readText(file: Buffer): ArticleText {
  return JSON.parse(gunzipSync(splitFile(file).text).toString('utf8')) as ArticleText;
}
