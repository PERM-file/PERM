import { sha256 } from '@noble/hashes/sha2.js';
import { createBase58check } from '@scure/base';
import { validateMnemonic } from '@scure/bip39';
import { wordlist } from '@scure/bip39/wordlists/english.js';
import type { Finding, Level } from './findings';

export type { Finding, Level } from './findings';

/**
 * The safety check, run in the browser before anything becomes permanent.
 * It looks for the mistakes that cannot be undone once a file is public:
 * secrets that unlock money or accounts, a photo's hidden location, personal
 * data, and programs. Nothing about the file leaves the device for this.
 * What each finding level means is described in ./findings.
 */
/** Files above this are scanned at the start and the end only. */
const FULL_SCAN_BYTES = 16 * 1024 * 1024;
const EDGE_BYTES = 8 * 1024 * 1024;

const b58check = createBase58check(sha256);
const BIP39 = new Set(wordlist);

// --- File types -----------------------------------------------------------------

const startsWith = (b: Uint8Array, sig: number[], at = 0) => sig.every((v, i) => b[at + i] === v);
const ascii = (s: string) => Array.from(s, (c) => c.charCodeAt(0));

function isNativeProgram(b: Uint8Array): string | null {
  if (startsWith(b, ascii('MZ')) && b.length > 0x40) {
    const pe = b[0x3c]! | (b[0x3d]! << 8) | (b[0x3e]! << 16) | (b[0x3f]! << 24);
    if (pe > 0 && pe + 4 <= b.length && startsWith(b, ascii('PE\0\0'), pe)) return 'a windows program';
  }
  if (startsWith(b, [0x7f, 0x45, 0x4c, 0x46])) return 'a linux program';
  for (const m of [[0xfe, 0xed, 0xfa, 0xce], [0xfe, 0xed, 0xfa, 0xcf], [0xce, 0xfa, 0xed, 0xfe], [0xcf, 0xfa, 0xed, 0xfe]]) {
    if (startsWith(b, m)) return 'a mac program';
  }
  // 0xCAFEBABE is both a universal Mac binary and a Java class: a program either way.
  if (startsWith(b, [0xca, 0xfe, 0xba, 0xbe])) return 'a program';
  return null;
}

function archiveKind(b: Uint8Array): string | null {
  if (startsWith(b, [0x50, 0x4b, 0x03, 0x04]) || startsWith(b, [0x50, 0x4b, 0x05, 0x06])) return 'zip';
  if (startsWith(b, [0x37, 0x7a, 0xbc, 0xaf, 0x27, 0x1c])) return '7z';
  if (startsWith(b, ascii('Rar!\x1a\x07'))) return 'rar';
  if (startsWith(b, [0x1f, 0x8b])) return 'gzip';
  if (startsWith(b, [0xfd, 0x37, 0x7a, 0x58, 0x5a, 0x00])) return 'xz';
  if (startsWith(b, ascii('BZh'))) return 'bzip2';
  if (b.length > 262 && startsWith(b, ascii('ustar'), 257)) return 'tar';
  return null;
}

const SCRIPT_EXTENSIONS = new Set(['bat', 'cmd', 'ps1', 'vbs', 'vbe', 'js', 'mjs', 'cjs', 'jse', 'wsf', 'sh', 'bash', 'py', 'rb', 'pl', 'php', 'jar', 'apk', 'msi', 'scr', 'com', 'exe', 'dll', 'app', 'dmg', 'deb', 'rpm', 'lnk']);

// --- Text -----------------------------------------------------------------------

/** Parts of the file worth reading as text: all of it for text, printable runs for the rest. */
function readableText(b: Uint8Array): string {
  const head = b.subarray(0, 8192);
  const binary = head.includes(0);
  if (!binary) return new TextDecoder('utf-8', { fatal: false }).decode(b);
  const runs: string[] = [];
  let start = -1;
  for (let i = 0; i <= b.length; i++) {
    const c = i < b.length ? b[i]! : 0;
    const printable = (c >= 0x20 && c < 0x7f) || c === 0x09 || c === 0x0a || c === 0x0d;
    if (printable && start < 0) start = i;
    else if (!printable && start >= 0) {
      if (i - start >= 6) runs.push(String.fromCharCode(...b.subarray(start, Math.min(i, start + 4096))));
      start = -1;
    }
  }
  return runs.join('\n');
}

const PHRASE_LENGTHS = [24, 21, 18, 15, 12];

/**
 * A valid BIP-39 phrase of 12 to 24 words. Words count as one phrase when only
 * spaces, line breaks, commas or list numbers ("1.", "02)") sit between them;
 * any other word or a full stop ends it. Only whole runs, or the start or end
 * of a run of up to 30 words, are tried, so ordinary prose made of common
 * words does not match by chance.
 */
export function findSeedPhrase(text: string): boolean {
  const tokens = text.toLowerCase().split(/[\s,]+/);
  let run: string[] = [];
  const check = () => {
    const n = run.length;
    if (n < 12 || n > 30) return false;
    return PHRASE_LENGTHS.some(
      (k) =>
        k <= n &&
        (validateMnemonic(run.slice(0, k).join(' '), wordlist) || validateMnemonic(run.slice(n - k).join(' '), wordlist)),
    );
  };
  for (const raw of tokens) {
    if (raw === '' || /^\d{1,2}[.):-]?$/.test(raw)) continue;
    const word = raw.replace(/^\d{1,2}[.):-]/, '');
    if (BIP39.has(word)) {
      run.push(word);
    } else {
      if (check()) return true;
      run = [];
    }
  }
  return check();
}

const BASE58 = '[1-9A-HJ-NP-Za-km-z]';

/** Bitcoin and Litecoin private keys in wallet import format (mainnet and testnet). */
export function findWif(text: string): boolean {
  for (const m of text.matchAll(new RegExp(`(?<![1-9A-HJ-NP-Za-km-z])[5KLT69c]${BASE58}{50,51}(?![1-9A-HJ-NP-Za-km-z])`, 'g'))) {
    try {
      const d = b58check.decode(m[0]);
      const versionOk = d[0] === 0x80 || d[0] === 0xb0 || d[0] === 0xef;
      if (versionOk && (d.length === 33 || (d.length === 34 && d[33] === 0x01))) return true;
    } catch {
      // Not a checksummed key.
    }
  }
  return false;
}

/** BIP-32 extended private keys: xprv, yprv, zprv, tprv and Litecoin's Ltpv. */
export function findExtendedPrivateKey(text: string): boolean {
  for (const m of text.matchAll(new RegExp(`\\b(?:[xyzuvt]prv|Ltpv|Mtpv|ttpv)${BASE58}{100,108}\\b`, 'g'))) {
    try {
      if (b58check.decode(m[0]).length === 78) return true;
    } catch {
      // Not a checksummed key.
    }
  }
  return false;
}

const PEM_PRIVATE = /-----BEGIN [A-Z0-9 ]*PRIVATE KEY( BLOCK)?-----/;
const HEX_KEY_IN_CONTEXT = /(?:priv(?:ate)?[\s_-]?key|secret[\s_-]?key)["'\s:=]{0,12}(?:0x)?[0-9a-fA-F]{64}(?![0-9a-fA-F])/i;

const TOKENS: [string, RegExp][] = [
  ['an aws access key', /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/],
  ['a github token', /\b(?:gh[pousr]_[A-Za-z0-9]{36}|github_pat_[A-Za-z0-9_]{60,})\b/],
  ['a stripe secret key', /\b[sr]k_live_[0-9A-Za-z]{20,}\b/],
  ['a slack token', /\bxox[abposr]-[0-9A-Za-z-]{10,}\b/],
  ['a google api key', /\bAIza[0-9A-Za-z_-]{35}\b/],
  ['an ai service api key', /\bsk-(?:proj-|ant-api\d\d-)?[A-Za-z0-9_-]{32,}\b/],
];

const EMAIL = /\b[A-Za-z0-9._%+-]{1,64}@[A-Za-z0-9.-]{1,253}\.[A-Za-z]{2,24}\b/g;
const PHONE = /(?<![\w+])\+\d{1,3}[\s.-]?(?:\(?\d{1,4}\)?[\s.-]?){2,4}\d{2,4}(?!\w)/g;
const IBAN = /\b[A-Z]{2}\d{2}(?: ?[A-Z0-9]{4}){2,7}(?: ?[A-Z0-9]{1,3})?\b/g;

function ibanValid(raw: string): boolean {
  const s = raw.replace(/ /g, '');
  if (s.length < 15 || s.length > 34) return false;
  const moved = s.slice(4) + s.slice(0, 4);
  let rest = 0;
  for (const ch of moved) {
    const v = ch >= 'A' && ch <= 'Z' ? String(ch.charCodeAt(0) - 55) : ch;
    for (const d of v) rest = (rest * 10 + Number(d)) % 97;
  }
  return rest === 1;
}

const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

// --- Photos ---------------------------------------------------------------------

/** True when a TIFF/EXIF block holds a GPS position. */
export function exifHasGps(tiff: Uint8Array): boolean {
  if (tiff.length < 8) return false;
  const le = tiff[0] === 0x49 && tiff[1] === 0x49;
  if (!le && !(tiff[0] === 0x4d && tiff[1] === 0x4d)) return false;
  const u16 = (o: number) => (le ? tiff[o]! | (tiff[o + 1]! << 8) : (tiff[o]! << 8) | tiff[o + 1]!);
  const u32 = (o: number) =>
    le
      ? (tiff[o]! | (tiff[o + 1]! << 8) | (tiff[o + 2]! << 16) | (tiff[o + 3]! << 24)) >>> 0
      : ((tiff[o]! << 24) | (tiff[o + 1]! << 16) | (tiff[o + 2]! << 8) | tiff[o + 3]!) >>> 0;
  const entries = (ifd: number) => {
    if (ifd + 2 > tiff.length) return [];
    const n = u16(ifd);
    const out: [number, number][] = [];
    for (let i = 0; i < n && ifd + 2 + i * 12 + 12 <= tiff.length; i++) {
      const e = ifd + 2 + i * 12;
      out.push([u16(e), u32(e + 8)]);
    }
    return out;
  };
  const gps = entries(u32(4)).find(([tag]) => tag === 0x8825);
  if (!gps) return false;
  // Latitude (2) or longitude (4) present: an actual position, not an empty block.
  return entries(gps[1]).some(([tag]) => tag === 0x0002 || tag === 0x0004);
}

interface Metadata {
  gps: boolean;
  other: boolean;
}

function jpegMetadata(b: Uint8Array): Metadata | null {
  if (!startsWith(b, [0xff, 0xd8])) return null;
  const meta = { gps: false, other: false };
  for (const seg of jpegSegments(b)) {
    if (seg.marker === 0xe1) {
      const body = b.subarray(seg.start + 4, seg.end);
      if (startsWith(body, ascii('Exif\0\0'))) {
        meta.other = true;
        if (exifHasGps(body.subarray(6))) meta.gps = true;
      } else {
        meta.other = true;
        if (/GPSLatitude|GPSLongitude/.test(new TextDecoder().decode(body))) meta.gps = true;
      }
    } else if (seg.marker === 0xfe || (seg.marker >= 0xe3 && seg.marker <= 0xef && seg.marker !== 0xee)) {
      meta.other = true;
    }
  }
  return meta;
}

interface Segment {
  marker: number;
  start: number;
  end: number;
}

/** JPEG segments before the image data. */
function jpegSegments(b: Uint8Array): Segment[] {
  const out: Segment[] = [];
  let i = 2;
  while (i + 4 <= b.length && b[i] === 0xff) {
    const marker = b[i + 1]!;
    if (marker === 0xda || marker === 0xd9) break; // start of scan / end of image
    const len = (b[i + 2]! << 8) | b[i + 3]!;
    if (len < 2 || i + 2 + len > b.length) break;
    out.push({ marker, start: i, end: i + 2 + len });
    i += 2 + len;
  }
  return out;
}

const PNG_SIG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const PNG_META = new Set(['eXIf', 'tEXt', 'zTXt', 'iTXt', 'tIME']);

function pngChunks(b: Uint8Array) {
  const out: { type: string; start: number; end: number; data: Uint8Array }[] = [];
  let i = 8;
  while (i + 12 <= b.length) {
    const len = ((b[i]! << 24) | (b[i + 1]! << 16) | (b[i + 2]! << 8) | b[i + 3]!) >>> 0;
    const type = String.fromCharCode(...b.subarray(i + 4, i + 8));
    const end = i + 12 + len;
    if (end > b.length) break;
    out.push({ type, start: i, end, data: b.subarray(i + 8, i + 8 + len) });
    i = end;
    if (type === 'IEND') break;
  }
  return out;
}

function pngMetadata(b: Uint8Array): Metadata | null {
  if (!startsWith(b, PNG_SIG)) return null;
  const meta = { gps: false, other: false };
  for (const c of pngChunks(b)) {
    if (!PNG_META.has(c.type)) continue;
    meta.other = true;
    if (c.type === 'eXIf' && exifHasGps(c.data)) meta.gps = true;
    if (c.type !== 'eXIf' && /GPSLatitude|GPSLongitude/.test(new TextDecoder().decode(c.data))) meta.gps = true;
  }
  return meta;
}

function webpChunks(b: Uint8Array) {
  const out: { type: string; start: number; end: number; data: Uint8Array }[] = [];
  let i = 12;
  while (i + 8 <= b.length) {
    const type = String.fromCharCode(...b.subarray(i, i + 4));
    const len = (b[i + 4]! | (b[i + 5]! << 8) | (b[i + 6]! << 16) | (b[i + 7]! << 24)) >>> 0;
    const end = i + 8 + len + (len & 1);
    if (i + 8 + len > b.length) break;
    out.push({ type, start: i, end: Math.min(end, b.length), data: b.subarray(i + 8, i + 8 + len) });
    i = end;
  }
  return out;
}

const isWebp = (b: Uint8Array) => startsWith(b, ascii('RIFF')) && startsWith(b, ascii('WEBP'), 8);

function webpMetadata(b: Uint8Array): Metadata | null {
  if (!isWebp(b)) return null;
  const meta = { gps: false, other: false };
  for (const c of webpChunks(b)) {
    if (c.type === 'EXIF') {
      meta.other = true;
      const tiff = startsWith(c.data, ascii('Exif\0\0')) ? c.data.subarray(6) : c.data;
      if (exifHasGps(tiff)) meta.gps = true;
    } else if (c.type === 'XMP ') {
      meta.other = true;
      if (/GPSLatitude|GPSLongitude/.test(new TextDecoder().decode(c.data))) meta.gps = true;
    }
  }
  return meta;
}

/**
 * A copy of a JPEG, PNG or WebP without its hidden metadata: location, camera,
 * dates, comments. The picture itself is untouched, byte for byte. Colour
 * profiles stay, so colours look the same. Null for other formats.
 */
export function stripMetadata(b: Uint8Array): Uint8Array<ArrayBuffer> | null {
  if (startsWith(b, [0xff, 0xd8])) {
    const segs = jpegSegments(b);
    const drop = (m: number) => m === 0xfe || (m >= 0xe1 && m <= 0xef && m !== 0xe2 && m !== 0xee);
    const parts: Uint8Array[] = [b.subarray(0, 2)];
    for (const s of segs) if (!drop(s.marker)) parts.push(b.subarray(s.start, s.end));
    const last = segs.at(-1);
    parts.push(b.subarray(last ? last.end : 2));
    return join(parts);
  }
  if (startsWith(b, PNG_SIG)) {
    const parts: Uint8Array[] = [b.subarray(0, 8)];
    const chunks = pngChunks(b);
    for (const c of chunks) if (!PNG_META.has(c.type)) parts.push(b.subarray(c.start, c.end));
    const last = chunks.at(-1);
    if (last && last.end < b.length) parts.push(b.subarray(last.end));
    return join(parts);
  }
  if (isWebp(b)) {
    const chunks = webpChunks(b).filter((c) => c.type !== 'EXIF' && c.type !== 'XMP ');
    const body = join(chunks.map((c) => b.subarray(c.start, c.end)));
    const out = join([b.subarray(0, 12), body]);
    let at = 12;
    for (const c of chunks) {
      // VP8X flags: clear the EXIF (0x08) and XMP (0x04) bits for the removed chunks.
      if (c.type === 'VP8X') out[at + 8]! &= ~0x0c;
      at += c.end - c.start;
    }
    const size = out.length - 8;
    out.set([size & 0xff, (size >> 8) & 0xff, (size >> 16) & 0xff, size >>> 24], 4);
    return out;
  }
  return null;
}

function join(parts: Uint8Array[]): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

// --- The check ------------------------------------------------------------------

export function checkBytes(bytes: Uint8Array, name: string, mimeType: string): Finding[] {
  const out: Finding[] = [];
  const ext = (name.split('.').pop() ?? '').toLowerCase();

  const program = isNativeProgram(bytes);
  if (program) {
    out.push({ level: 'block', id: 'program', text: `this file is ${program}. PERM does not store programs, which could harm anyone who opens them later.` });
  } else if (SCRIPT_EXTENSIONS.has(ext) || startsWith(bytes, ascii('#!'))) {
    out.push({ level: 'warn', id: 'script', text: 'this file looks like a script or installer: it runs code when opened. only store it if you are sure it is harmless.' });
  }

  const archive = archiveKind(bytes);
  if (archive && !program) {
    out.push({
      level: 'warn',
      id: 'archive',
      text: `this is a packed file (${archive}, which includes office documents). PERM cannot look inside: everything in it becomes public forever.`,
    });
  }

  const text = readableText(bytes);

  if (findSeedPhrase(text)) {
    out.push({ level: 'block', id: 'seed-phrase', text: 'this file contains a wallet recovery phrase. anyone who reads it could take the funds, forever.' });
  }
  if (findWif(text) || findExtendedPrivateKey(text) || PEM_PRIVATE.test(text)) {
    out.push({ level: 'block', id: 'private-key', text: 'this file contains a private key. anyone who reads it could use it, forever.' });
  } else if (HEX_KEY_IN_CONTEXT.test(text)) {
    // A bare 64-character hex code has no checksum: it may be an example from documentation.
    out.push({ level: 'warn', id: 'private-key', text: 'this file seems to contain a private key. if it is a real one, anyone could use it, forever.' });
  }
  const tokens = TOKENS.filter(([, re]) => re.test(text)).map(([label]) => label);
  if (tokens.length) {
    out.push({ level: 'warn', id: 'token', text: `this file seems to contain ${tokens.join(' and ')}. if it is real, it would be public forever.` });
  }

  const emails = new Set(text.match(EMAIL) ?? []).size;
  const phones = new Set((text.match(PHONE) ?? []).map((p) => p.replace(/\D/g, ''))).size;
  const ibans = new Set((text.match(IBAN) ?? []).filter(ibanValid)).size;
  const personal = [
    emails && count(emails, 'email address', 'email addresses'),
    phones && count(phones, 'phone number', 'phone numbers'),
    ibans && count(ibans, 'bank account number', 'bank account numbers'),
  ].filter(Boolean);
  if (personal.length) {
    out.push({ level: 'warn', id: 'personal', text: `this file contains ${personal.join(', ')}. make sure each one may be public forever.` });
  }

  const isMarkup = /html|svg|xml/.test(mimeType) || ['html', 'htm', 'svg', 'xhtml', 'xml'].includes(ext);
  if (isMarkup && /<script\b|javascript:|\son[a-z]+\s*=/i.test(text)) {
    out.push({ level: 'warn', id: 'active-content', text: 'this page contains code that runs when it is opened. some viewers will run it.' });
  }
  if (startsWith(bytes, ascii('%PDF')) && /\/(?:JavaScript|JS|Launch)\b/.test(text)) {
    out.push({ level: 'warn', id: 'pdf-code', text: 'this pdf contains code or actions that run when it is opened.' });
  }

  const meta = jpegMetadata(bytes) ?? pngMetadata(bytes) ?? webpMetadata(bytes);
  if (meta?.gps) {
    out.push({ level: 'warn', id: 'location', text: 'this photo contains the place where it was taken. remove it before storing, or it is public forever.', fix: 'strip-metadata' });
  } else if (meta?.other) {
    out.push({ level: 'info', id: 'metadata', text: 'this image carries hidden details, such as the camera or the date. you can remove them.', fix: 'strip-metadata' });
  }

  const order: Record<Level, number> = { block: 0, warn: 1, info: 2 };
  return out.sort((a, b) => order[a.level] - order[b.level]);
}

/**
 * Check a file. Files up to 16 MiB are read in full; for larger ones the first
 * and last 8 MiB, where headers, metadata and text-like content sit.
 */
export async function checkFile(file: Blob & { name: string }, mimeType: string): Promise<Finding[]> {
  const read = async (b: Blob) => new Uint8Array(await b.arrayBuffer());
  const bytes =
    file.size <= FULL_SCAN_BYTES
      ? await read(file)
      : join([await read(file.slice(0, EDGE_BYTES)), new Uint8Array(1), await read(file.slice(file.size - EDGE_BYTES))]);
  return checkBytes(bytes, file.name, mimeType);
}

/** A copy of the file without hidden image metadata, or null when there is nothing to remove. */
export async function withoutMetadata(file: File): Promise<File | null> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  const clean = stripMetadata(bytes);
  if (!clean || clean.length === bytes.length) return null;
  return new File([clean], file.name, { type: file.type, lastModified: file.lastModified });
}

export { hold } from './findings';
