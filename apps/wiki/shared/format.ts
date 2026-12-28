/**
 * How an article is stored on a blockchain, so that anyone can read it back
 * without this site:
 *
 *   "permwiki1\n"  10 bytes
 *   length         4 bytes, big endian: size of the text part
 *   text           gzip of the JSON below
 *   images         the image files one after another, sizes in text.images
 *
 * The result is cut into pieces of PIECE_BYTES, each one an inscription. Put
 * together in order, the pieces are the article again.
 *
 * This format is written into chains. Never change it: add a new version.
 */

export const MAGIC = 'permwiki1\n';
export const HEAD_BYTES = MAGIC.length + 4;

/** Fits under PERM's 390,000-byte limit for one inscription. */
export const PIECE_BYTES = 388_000;

export const PIECE_TYPE = 'application/x-permwiki';

export interface ArticleImage {
  w: number;
  h: number;
  /** File name on Wikimedia Commons, where its author and license are. */
  name: string;
  mime: string;
  size: number;
}

/** Level (2 or 3), text and element id of a heading. */
export type Heading = [level: number, text: string, id: string];

export interface ArticleText {
  title: string;
  /** Path on Wikipedia, such as "Red_fox". */
  page: string;
  revision: number;
  edition: string;
  source: string;
  license: string;
  /** The opening words, for previews. */
  lead: string;
  contents: Heading[];
  /** Images are `<img data-i="n">`, links to articles `<a href="/wiki/Path#section">`. */
  html: string;
  images: ArticleImage[];
}

export function pieceCount(bytes: number): number {
  return Math.ceil(bytes / PIECE_BYTES);
}

/** The text part (still compressed) and where the images start. */
export function splitFile(file: Uint8Array): { text: Uint8Array; imagesAt: number } {
  if (new TextDecoder().decode(file.subarray(0, MAGIC.length)) !== MAGIC) throw new Error('this is not a stored article');
  const length = new DataView(file.buffer, file.byteOffset).getUint32(MAGIC.length);
  const imagesAt = HEAD_BYTES + length;
  if (imagesAt > file.length) throw new Error('the article is cut off');
  return { text: file.subarray(HEAD_BYTES, imagesAt), imagesAt };
}

/** Path of an article on this site. */
export const wikiPath = (page: string) => `/wiki/${encodeURIComponent(page).replaceAll('%2F', '/').replaceAll('%3A', ':').replaceAll('%2C', ',')}`;
