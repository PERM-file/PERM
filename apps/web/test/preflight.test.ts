import { readFileSync } from 'node:fs';
import { sha256 } from '@noble/hashes/sha2.js';
import { createBase58check } from '@scure/base';
import { entropyToMnemonic, generateMnemonic } from '@scure/bip39';
import { wordlist } from '@scure/bip39/wordlists/english.js';
import { describe, expect, it } from 'vitest';
import { checkBytes, exifHasGps, findSeedPhrase, hold, stripMetadata, type Finding } from '../src/preflight.js';

const enc = (s: string) => new TextEncoder().encode(s);
const ids = (f: Finding[]) => f.map((x) => `${x.level}:${x.id}`);
const textFile = (s: string, name = 'notes.txt') => checkBytes(enc(s), name, 'text/plain');
const b58check = createBase58check(sha256);

const concat = (...parts: (Uint8Array | number[])[]) => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
};
const u16le = (n: number) => [n & 0xff, n >> 8];
const u32le = (n: number) => [n & 0xff, (n >> 8) & 0xff, (n >> 16) & 0xff, n >>> 24];
const u16be = (n: number) => [n >> 8, n & 0xff];
const u32be = (n: number) => [n >>> 24, (n >> 16) & 0xff, (n >> 8) & 0xff, n & 0xff];

/** A little-endian TIFF block: IFD0 with one GPS pointer, and a GPS IFD with the given tags. */
function tiff(gpsTags: number[]): Uint8Array {
  const ifd0 = 8;
  const gpsAt = ifd0 + 2 + 12 + 4;
  const entry = (tag: number, type: number, count: number, value: number) => [...u16le(tag), ...u16le(type), ...u32le(count), ...u32le(value)];
  return new Uint8Array([
    0x49, 0x49, 0x2a, 0x00, ...u32le(ifd0),
    ...u16le(1), ...entry(0x8825, 4, 1, gpsAt), ...u32le(0),
    ...u16le(gpsTags.length), ...gpsTags.flatMap((t) => entry(t, 3, 1, 0)), ...u32le(0),
  ]);
}

const JPEG_BODY = [0xff, 0xdb, ...u16be(4), 0x00, 0x01, 0xff, 0xda, ...u16be(4), 0x0a, 0x0b, 0x12, 0x34, 0x56, 0xff, 0xd9];
const segment = (marker: number, body: Uint8Array | number[]) => concat([0xff, marker, ...u16be(body.length + 2)], body);
const jpeg = (...segments: Uint8Array[]) => concat([0xff, 0xd8], ...segments, JPEG_BODY);
const exifSegment = (gpsTags: number[]) => segment(0xe1, concat(enc('Exif\0\0'), tiff(gpsTags)));

describe('secrets', () => {
  it('blocks a recovery phrase of any valid length, in common layouts', () => {
    for (const strength of [128, 160, 192, 224, 256]) {
      const phrase = generateMnemonic(wordlist, strength);
      expect(ids(textFile(phrase))).toEqual(['block:seed-phrase']);
      const numbered = phrase.split(' ').map((w, i) => `${i + 1}. ${w}`).join('\n');
      expect(ids(textFile(`my wallet\n\n${numbered}\n\ndo not share`))).toEqual(['block:seed-phrase']);
      expect(ids(textFile(`backup: ${phrase.toUpperCase().split(' ').join(', ')}`))).toEqual(['block:seed-phrase']);
    }
  });

  it('finds a phrase after a label made of list words', () => {
    const phrase = entropyToMnemonic(new Uint8Array(16).fill(7), wordlist);
    // "seed" and "phrase" are not list words, but "word" and "list" are.
    expect(findSeedPhrase(`word list ${phrase}`)).toBe(true);
    expect(findSeedPhrase(`${phrase} copy`)).toBe(true);
  });

  it('ignores words from the list that do not form a valid phrase', () => {
    const phrase = entropyToMnemonic(new Uint8Array(16).fill(7), wordlist).split(' ');
    const broken = [...phrase.slice(0, 11), phrase[11] === 'zoo' ? 'zero' : 'zoo'].join(' ');
    expect(findSeedPhrase(broken)).toBe(false);
    expect(findSeedPhrase(phrase.slice(0, 11).join(' '))).toBe(false);
  });

  it('does not flag ordinary prose', () => {
    for (const path of ['../../../README.md', '../../../SECURITY.md', '../src/faq.tsx']) {
      const text = readFileSync(new URL(path, import.meta.url), 'utf8');
      expect(checkBytes(enc(text), 'doc.md', 'text/markdown').filter((f) => f.level === 'block')).toEqual([]);
    }
    const prose = 'the bird sat on the fence and watched the river flow past the old mill. ';
    expect(textFile(prose.repeat(200))).toEqual([]);
  });

  it('blocks private keys in wallet import format', () => {
    const key = new Uint8Array(32).fill(0x11);
    for (const version of [0x80, 0xb0, 0xef]) {
      expect(ids(textFile(`key ${b58check.encode(concat([version], key, [0x01]))}`))).toEqual(['block:private-key']);
      expect(ids(textFile(b58check.encode(concat([version], key))))).toEqual(['block:private-key']);
    }
    // One wrong character breaks the checksum: not a key.
    const wif = b58check.encode(concat([0x80], key, [0x01]));
    expect(textFile(wif.slice(0, -1) + (wif.endsWith('a') ? 'b' : 'a'))).toEqual([]);
  });

  it('blocks extended private keys, but not public ones', () => {
    // BIP-32 test vector 1, master key.
    const xprv = 'xprv9s21ZrQH143K3QTDL4LXw2F7HEK3wJUD2nW2nRk4stbPy6cq3jPPqjiChkVvvNKmPGJxWUtg6LnF5kejMRNNU3TGtRBeJgk33yuGBxrMPHi';
    const xpub = 'xpub661MyMwAqRbcFtXgS5sYJABqqG9YLmC4Q1Rdap9gSE8NqtwybGhePY2gZ29ESFjqJoCu1Rupje8YtGqsefD265TMg7usUDFdp6W1EGMcet8';
    expect(ids(textFile(xprv))).toEqual(['block:private-key']);
    expect(textFile(xpub)).toEqual([]);
  });

  it('blocks pem private keys, and warns about labelled hex keys', () => {
    expect(ids(textFile('-----BEGIN ' + 'EC PRIVATE KEY-----\nMHcCAQEE\n-----END EC PRIVATE KEY-----'))).toEqual(['block:private-key']);
    expect(ids(textFile('-----BEGIN ' + 'OPENSSH PRIVATE KEY-----\nb3BlbnNzaA=='))).toEqual(['block:private-key']);
    // Without a checksum it could be an example from documentation: a warning to confirm.
    expect(ids(textFile(`PRIVATE_KEY=0x${'ab'.repeat(32)}`, '.env'))).toEqual(['warn:private-key']);
    expect(ids(textFile(`{"privateKey": "${'cd'.repeat(32)}"}`, 'wallet.json'))).toEqual(['warn:private-key']);
    // A file hash is not a key.
    expect(textFile(`sha-256 ${'ef'.repeat(32)}`)).toEqual([]);
  });

  it('warns about api tokens', () => {
    // Built from parts so the test file holds no token-shaped string.
    const tokens = [
      'AKIA' + 'Z'.repeat(16),
      'gh' + 'p_' + 'a1'.repeat(18),
      'sk' + '_live_' + 'x'.repeat(24),
      'xo' + 'xb-' + '1234567890-abc',
      'AI' + 'za' + 'B'.repeat(35),
      's' + 'k-proj-' + 'q'.repeat(40),
    ];
    for (const t of tokens) expect(ids(textFile(`token: ${t}`))).toEqual(['warn:token']);
  });
});

describe('personal data', () => {
  it('counts emails, phone numbers and valid ibans', () => {
    const text = 'write to ana@example.org or ana@example.org, call +49 30 1234567, pay DE89 3704 0044 0532 0130 00. ' + 'ref XX00 0000 0000 0000 00';
    const f = textFile(text);
    expect(ids(f)).toEqual(['warn:personal']);
    expect(f[0]!.text).toContain('1 email address, 1 phone number, 1 bank account number');
  });

  it('leaves plain numbers and handles alone', () => {
    expect(textFile('order 12345678, version 2.5.0, @perm_file, 2026-12-22')).toEqual([]);
  });
});

describe('programs and code', () => {
  it('blocks windows, linux and mac programs', () => {
    const pe = new Uint8Array(0x100);
    pe.set(enc('MZ'));
    pe.set(u32le(0x80), 0x3c);
    pe.set(enc('PE\0\0'), 0x80);
    expect(ids(checkBytes(pe, 'setup.exe', 'application/octet-stream'))).toEqual(['block:program']);
    expect(ids(checkBytes(concat([0x7f, 0x45, 0x4c, 0x46], new Uint8Array(60)), 'tool', ''))).toEqual(['block:program']);
    expect(ids(checkBytes(concat([0xcf, 0xfa, 0xed, 0xfe], new Uint8Array(60)), 'tool', ''))).toEqual(['block:program']);
  });

  it('does not take a text file starting with MZ for a program', () => {
    expect(textFile('MZ is the start of a windows program.')).toEqual([]);
  });

  it('warns about scripts by name or by #!', () => {
    expect(ids(textFile('echo hi', 'run.sh'))).toEqual(['warn:script']);
    expect(ids(textFile('#!/usr/bin/env node\nconsole.log(1)', 'run'))).toEqual(['warn:script']);
  });

  it('warns about archives PERM cannot look into', () => {
    expect(ids(checkBytes(concat([0x50, 0x4b, 0x03, 0x04], new Uint8Array(40)), 'a.zip', 'application/zip'))).toEqual(['warn:archive']);
    expect(ids(checkBytes(concat([0x1f, 0x8b, 0x08], new Uint8Array(40)), 'a.gz', 'application/gzip'))).toEqual(['warn:archive']);
  });

  it('warns about pages, images and pdfs that run code', () => {
    expect(ids(checkBytes(enc('<svg><script>alert(1)</script></svg>'), 'a.svg', 'image/svg+xml'))).toEqual(['warn:active-content']);
    expect(ids(checkBytes(enc('<img src=x onerror="go()">'), 'a.html', 'text/html'))).toEqual(['warn:active-content']);
    expect(checkBytes(enc('<svg><circle r="4"/></svg>'), 'a.svg', 'image/svg+xml')).toEqual([]);
    expect(ids(checkBytes(enc('%PDF-1.7\n1 0 obj << /OpenAction << /S /JavaScript /JS (app.alert(1)) >> >>'), 'a.pdf', 'application/pdf'))).toEqual([
      'warn:pdf-code',
    ]);
    expect(checkBytes(enc('%PDF-1.7\n1 0 obj << /Type /Catalog >>'), 'a.pdf', 'application/pdf')).toEqual([]);
  });
});

describe('photos', () => {
  it('reads a gps position from exif, and only a real one', () => {
    expect(exifHasGps(tiff([0x0000, 0x0002, 0x0004]))).toBe(true);
    expect(exifHasGps(tiff([0x0000]))).toBe(false);
    expect(exifHasGps(new Uint8Array([1, 2, 3]))).toBe(false);
  });

  it('warns about a jpeg location, and removes it without touching the picture', () => {
    const icc = segment(0xe2, concat(enc('ICC_PROFILE\0'), [1, 1, 9, 9]));
    const photo = jpeg(segment(0xe0, enc('JFIF\0\x01\x02')), exifSegment([0x0002, 0x0004]), icc, segment(0xfe, enc('taken at home')));
    const f = checkBytes(photo, 'a.jpg', 'image/jpeg');
    expect(ids(f)).toEqual(['warn:location']);
    expect(f[0]!.fix).toBe('strip-metadata');

    const clean = stripMetadata(photo)!;
    expect(checkBytes(clean, 'a.jpg', 'image/jpeg')).toEqual([]);
    expect(clean).toEqual(jpeg(segment(0xe0, enc('JFIF\0\x01\x02')), icc));
  });

  it('notes other hidden details without a location', () => {
    expect(ids(checkBytes(jpeg(exifSegment([0x0000])), 'a.jpg', 'image/jpeg'))).toEqual(['info:metadata']);
    expect(checkBytes(jpeg(), 'a.jpg', 'image/jpeg')).toEqual([]);
  });

  it('handles png and webp', () => {
    const chunk = (type: string, data: Uint8Array) => concat(u32be(data.length), enc(type), data, [0, 0, 0, 0]);
    const png = concat([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], chunk('IHDR', new Uint8Array(13)), chunk('eXIf', tiff([0x0002])), chunk('tEXt', enc('Author\0me')), chunk('IDAT', new Uint8Array(5)), chunk('IEND', new Uint8Array()));
    expect(ids(checkBytes(png, 'a.png', 'image/png'))).toEqual(['warn:location']);
    const cleanPng = stripMetadata(png)!;
    expect(checkBytes(cleanPng, 'a.png', 'image/png')).toEqual([]);
    expect(cleanPng).toEqual(concat([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], chunk('IHDR', new Uint8Array(13)), chunk('IDAT', new Uint8Array(5)), chunk('IEND', new Uint8Array())));

    const wchunk = (type: string, data: Uint8Array) => concat(enc(type), u32le(data.length), data, data.length & 1 ? [0] : []);
    const body = concat(wchunk('VP8X', new Uint8Array([0x0c, 0, 0, 0, 0, 0, 0, 0, 0, 0])), wchunk('VP8 ', new Uint8Array(11)), wchunk('EXIF', tiff([0x0004])), wchunk('XMP ', enc('<x/>')));
    const webp = concat(enc('RIFF'), u32le(body.length + 4), enc('WEBP'), body);
    expect(ids(checkBytes(webp, 'a.webp', 'image/webp'))).toEqual(['warn:location']);
    const cleanWebp = stripMetadata(webp)!;
    expect(checkBytes(cleanWebp, 'a.webp', 'image/webp')).toEqual([]);
    const cleanBody = concat(wchunk('VP8X', new Uint8Array(10)), wchunk('VP8 ', new Uint8Array(11)));
    expect(cleanWebp).toEqual(concat(enc('RIFF'), u32le(cleanBody.length + 4), enc('WEBP'), cleanBody));
  });

  it('returns null for formats it does not rewrite', () => {
    expect(stripMetadata(enc('GIF89a'))).toBeNull();
  });
});

describe('what storing waits on', () => {
  const warn: Finding = { level: 'warn', id: 'personal', text: '' };
  const block: Finding = { level: 'block', id: 'program', text: '' };
  const info: Finding = { level: 'info', id: 'metadata', text: '' };
  it('holds while checking, on a block, and on an unconfirmed warning', () => {
    expect(hold(null, false)).toMatch(/running/);
    expect(hold([block, warn], true)).toMatch(/not offered/);
    expect(hold([warn], false)).toMatch(/confirm/);
    expect(hold([warn], true)).toBeNull();
    expect(hold([info], false)).toBeNull();
    expect(hold([], false)).toBeNull();
  });

  it('lists blocks first', () => {
    const pe = new Uint8Array(0x100);
    pe.set(enc('MZ'));
    pe.set(u32le(0x80), 0x3c);
    pe.set(enc('PE\0\0'), 0x80);
    pe.set(enc('mail ana@example.org'), 0xa0);
    expect(ids(checkBytes(pe, 'setup.exe', ''))).toEqual(['block:program', 'warn:personal']);
  });
});
