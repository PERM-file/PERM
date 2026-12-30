import '@fontsource-variable/jetbrains-mono/wght.css';
import { drawPicture, starOf } from '@perm/inscribe/picture';
import { ANONYMOUS } from '../../shared/names';

/**
 * Pictures people can post after they made articles permanent. Drawn in the
 * browser, 1600 x 900. Black, white and one typeface, on a grid of characters.
 */

export interface CardFacts {
  /** Name under the articles, as it is on chain. */
  name: string;
  /** What the star is made from: the address of the visitor's wallet, like the profile picture. */
  seed: string;
  titles: string[];
  /** Pictures from the articles, already loaded. */
  pictures: HTMLImageElement[];
  /** Everyone who helped so far, and all articles made permanent. */
  people: number;
  articles: number;
  bytes: number;
  day: string;
  /** First inscription, to look it up on the chain. */
  txid: string;
  /** Everything the wallet made permanent so far. */
  wallet: { articles: number; bytes: number; pieces: number; place: number; wallets: number; since: string } | null;
  /** Address of the site, once it may be shown. */
  site: string;
  mark: HTMLImageElement;
}

export const WIDTH = 1600;
export const HEIGHT = 900;
const EDGE = 84;
const FAMILY = "'JetBrains Mono Variable', ui-monospace, Menlo, Consolas, monospace";
const BLACK = '#0a0a0a';
const WHITE = '#ffffff';

interface Pen {
  x: CanvasRenderingContext2D;
  ink: string;
  paper: string;
  mark: HTMLImageElement;
}

const font = (size: number, weight = 800) => `${weight} ${size}px ${FAMILY}`;

function say(p: Pen, text: string, left: number, base: number, size: number, o: { weight?: number; color?: string; align?: CanvasTextAlign } = {}) {
  p.x.font = font(size, o.weight);
  p.x.fillStyle = o.color ?? p.ink;
  p.x.textAlign = o.align ?? 'left';
  p.x.fillText(text, left, base);
  return p.x.measureText(text).width;
}

function widthOf(p: Pen, text: string, size: number, weight?: number) {
  p.x.font = font(size, weight);
  return p.x.measureText(text).width;
}

/** The largest size at which the text fits. */
const fit = (p: Pen, text: string, width: number, most: number) => Math.min(most, (most * width) / Math.max(1, widthOf(p, text, most)));

const letters = (text: string) => [...new Intl.Segmenter().segment(text)].map((s) => s.segment);

/** Cut to a width, by whole characters. */
function clip(p: Pen, text: string, size: number, width: number, weight?: number) {
  if (widthOf(p, text, size, weight) <= width) return text;
  const all = letters(text);
  while (all.length > 1 && widthOf(p, `${all.join('').trimEnd()}…`, size, weight) > width) all.pop();
  return `${all.join('').trimEnd()}…`;
}

function wrap(p: Pen, text: string, size: number, width: number): string[] {
  const lines: string[] = [];
  for (const word of text.split(/\s+/)) {
    const longer = lines.length ? `${lines.at(-1)} ${word}` : word;
    if (lines.length && widthOf(p, longer, size) <= width) lines[lines.length - 1] = longer;
    else lines.push(word);
  }
  return lines;
}

/** Words as large as they go within a box; what still does not fit is cut. */
function block(p: Pen, text: string, width: number, lines: number, most: number, least: number) {
  let size = most;
  let rows = wrap(p, text, size, width);
  const fits = () => rows.length <= lines && rows.every((r) => widthOf(p, r, size) <= width);
  while (!fits() && size > least) rows = wrap(p, text, (size = Math.max(least, size - 4)), width);
  if (rows.length > lines) rows = [...rows.slice(0, lines - 1), rows.slice(lines - 1).join(' ')];
  return { size, rows: rows.map((r) => clip(p, r, size, width)) };
}

const weight = (bytes: number) => (bytes < 1e6 ? `${Math.max(1, Math.round(bytes / 1000))} KB` : `${(bytes / 1e6).toFixed(1)} MB`);
const things = (n: number, word: string) => `${n.toLocaleString('en-US')} ${word}${n === 1 ? '' : 's'}`;

/** Solid ink with the small holes of the PERM mark. */
function solid(p: Pen, left: number, top: number, width: number, height: number) {
  p.x.fillStyle = p.ink;
  p.x.fillRect(left, top, width, height);
  p.x.fillStyle = p.paper;
  p.x.globalAlpha = 0.45;
  for (let r = 0; r * 16 + 8 < height; r++) {
    for (let c = 0; c * 20 + 8 < width; c++) p.x.fillRect(left + c * 20 + (r % 2 ? 16 : 6), top + r * 16 + 7, 2, 2);
  }
  p.x.globalAlpha = 1;
}

function brand(p: Pen, right: number, top: number) {
  const color = p.ink;
  const width = widthOf(p, 'permWIKI', 52);
  say(p, 'permWIKI', right, top + 55, 52, { align: 'right', color });
  const mark = document.createElement('canvas');
  mark.width = 42;
  mark.height = 72;
  const m = mark.getContext('2d')!;
  m.drawImage(p.mark, 0, 0, 42, 72);
  m.globalCompositeOperation = 'source-in';
  m.fillStyle = color;
  m.fillRect(0, 0, 42, 72);
  p.x.drawImage(mark, right - width - 60, top);
}

function star(p: Pen, seed: string, cx: number, cy: number, cell: number, color = p.ink) {
  p.x.fillStyle = color;
  starOf(seed).forEach((line, r) =>
    line.forEach((on, c) => {
      if (on) p.x.fillRect(Math.round(cx + (c - 9.5) * cell), Math.round(cy + (r - 9.5) * cell), cell, cell);
    }),
  );
}

// --- The cards -----------------------------------------------------------------------------

/** What was made permanent, in a few words. */
const what = (f: CardFacts) => (f.titles.length === 1 ? f.titles[0]! : things(f.titles.length, 'article'));

function footer(p: Pen, f: CardFacts, color = p.ink) {
  say(p, f.site || 'human knowledge, kept forever', EDGE, HEIGHT - EDGE + 8, 40, { weight: 500, color });
}

/** A picture in one color: every dot is black or white, like the mark. */
function dots(p: Pen, image: HTMLImageElement, left: number, top: number, width: number, height: number) {
  const dot = 4;
  const cols = Math.ceil(width / dot);
  const rows = Math.ceil(height / dot);
  const small = document.createElement('canvas');
  small.width = cols;
  small.height = rows;
  const s = small.getContext('2d', { willReadFrequently: true })!;
  s.fillStyle = WHITE;
  s.fillRect(0, 0, cols, rows);
  s.imageSmoothingQuality = 'high';
  // Vector images may come without a size.
  const iw = image.naturalWidth || 300;
  const ih = image.naturalHeight || 300;
  const scale = Math.max(cols / iw, rows / ih);
  s.drawImage(image, (cols - iw * scale) / 2, (rows - ih * scale) * 0.3, iw * scale, ih * scale);
  const { data } = s.getImageData(0, 0, cols, rows);
  const light = Float32Array.from({ length: cols * rows }, (_, i) => (data[i * 4]! * 0.3 + data[i * 4 + 1]! * 0.59 + data[i * 4 + 2]! * 0.11) / 255);
  const sorted = light.slice().sort();
  const low = sorted[Math.floor(sorted.length * 0.05)]!;
  const high = Math.max(low + 0.15, sorted[Math.floor(sorted.length * 0.95)]!);
  p.x.save();
  p.x.beginPath();
  p.x.rect(left, top, width, height);
  p.x.clip();
  p.x.fillStyle = BLACK;
  p.x.fillRect(left, top, width, height);
  p.x.fillStyle = WHITE;
  for (let i = 0; i < light.length; i++) light[i] = Math.min(1, Math.max(0, (light[i]! - low) / (high - low)));
  // Atkinson: the error of each dot goes to its neighbours, which keeps shapes clear.
  for (let y = 0; y < rows; y++) {
    for (let x = 0; x < cols; x++) {
      const i = y * cols + x;
      const on = light[i]! > 0.5;
      if (on) p.x.fillRect(left + x * dot, top + y * dot, dot, dot);
      const rest = (light[i]! - Number(on)) / 8;
      for (const [dx, dy] of [[1, 0], [2, 0], [-1, 1], [0, 1], [1, 1], [0, 2]] as const) {
        if (x + dx >= 0 && x + dx < cols && y + dy < rows) light[i + dy * cols + dx]! += rest;
      }
    }
  }
  p.x.restore();
}

function pictureCard(p: Pen, f: CardFacts) {
  const head = 168;
  const top = 664;
  const shown = f.pictures.slice(0, 4);
  const width = WIDTH / shown.length;
  shown.forEach((image, i) => {
    dots(p, image, i * width, head, width, top - head);
    p.x.fillStyle = p.paper;
    if (i) p.x.fillRect(i * width - 6, head, 12, top - head);
  });
  solid(p, 0, top, WIDTH, HEIGHT - top);
  brand(p, WIDTH - EDGE, 48);
  const room = WIDTH - EDGE * 2 - widthOf(p, 'permWIKI', 52) - 130;
  const size = Math.max(52, fit(p, what(f), room, 80));
  say(p, clip(p, what(f), size, room), EDGE, 84 + size * 0.36, size);
  say(p, "PERM'd by", EDGE, top + 66, 40, { color: p.paper });
  say(p, f.name, EDGE, top + 162, fit(p, f.name, 1110, 104), { color: p.paper });
  say(p, `${f.titles.length === 1 ? 'article' : 'articles'} and ${shown.length === 1 ? 'picture' : 'pictures'} from wikipedia`, EDGE, HEIGHT - 28, 26, { weight: 500, color: p.paper });
  star(p, f.seed, 1410, top + (HEIGHT - top) / 2, 11, p.paper);
}

function starCard(p: Pen, f: CardFacts) {
  brand(p, WIDTH - EDGE, 60);
  star(p, f.seed, 1215, 510, 34);
  const name = block(p, f.name, 760, 3, 132, 60);
  const lines = block(p, `made ${what(f)} permanent`, 760, 4, 60, 44);
  const tall = name.rows.length * name.size * 1.08 + 30 + lines.rows.length * lines.size * 1.3;
  let y = Math.max(200, 450 - tall / 2) + name.size * 0.8;
  for (const row of name.rows) {
    say(p, row, EDGE, y, name.size);
    y += name.size * 1.08;
  }
  y += lines.size * 0.4;
  for (const row of lines.rows) {
    say(p, row, EDGE, y, lines.size, { weight: 500 });
    y += lines.size * 1.3;
  }
  footer(p, f);
}

function wordsCard(p: Pen, f: CardFacts) {
  brand(p, WIDTH - EDGE, 60);
  const title = block(p, what(f), WIDTH - EDGE * 2 - 40, 2, 150, 76);
  const line = title.size * 1.22;
  const tall = title.rows.length * line + 250;
  let y = Math.max(190, 455 - tall / 2);
  for (const row of title.rows) {
    solid(p, EDGE - 8, y, widthOf(p, row, title.size) + 48, line);
    say(p, row, EDGE + 16, y + line * 0.72, title.size, { color: p.paper });
    y += line;
  }
  say(p, 'can never be', EDGE, y + 126, 116);
  say(p, 'deleted again.', EDGE, y + 246, 116);
  const by = `PERM'd by ${f.name}`;
  say(p, by, EDGE, HEIGHT - EDGE + 8, fit(p, by, 1180, 44), { weight: 500 });
  star(p, f.seed, 1430, 735, 9);
}

function recordCard(p: Pen, f: CardFacts) {
  brand(p, WIDTH - EDGE, 60);
  say(p, 'permanent record', EDGE, 116, 52);
  const many = f.titles.length > 4;
  const listed = many ? f.titles.slice(0, 3) : f.titles;
  const rows: [string, string][] = [
    ...listed.map((t, i): [string, string] => [i ? '' : f.titles.length === 1 ? 'article' : 'articles', t]),
    ...(many ? [['', `and ${f.titles.length - 3} more`] as [string, string]] : []),
    ['kept by', f.name],
    ['date', f.day],
    ['size', `${weight(f.bytes)} on litecoin`],
    // An inscription leads to a wallet: not for people who gave no name.
    ...(f.name === ANONYMOUS ? [] : [['proof', `${f.txid.slice(0, 10)}…${f.txid.slice(-10)}`] as [string, string]]),
    ['expires', 'never'],
  ];
  const top = 176;
  const step = Math.min(92, (HEIGHT - 150 - top) / rows.length);
  const size = Math.min(48, step * 0.62);
  rows.forEach(([key, value], i) => {
    const y = top + i * step;
    if (key) {
      p.x.strokeStyle = p.ink;
      p.x.lineWidth = 3;
      p.x.setLineDash(i ? [10, 10] : []);
      p.x.beginPath();
      p.x.moveTo(EDGE, y);
      p.x.lineTo(WIDTH - EDGE, y);
      p.x.stroke();
      p.x.setLineDash([]);
    }
    const base = y + step / 2 + size * 0.36;
    say(p, key, EDGE, base, size, { weight: 400 });
    if (key === 'expires') {
      solid(p, 420, y + step * 0.1, widthOf(p, value, size) + 40, step * 0.8);
      say(p, value, 440, base, size, { color: p.paper });
    } else say(p, clip(p, value, size, WIDTH - EDGE - 440), 440, base, size);
  });
  footer(p, f);
  star(p, f.seed, WIDTH - EDGE - 60, 806, 6);
}

/** One of the people of the circle, a head and lines like on the site. */
function person(p: Pen, x: number, y: number, s: number, bold: boolean) {
  p.x.strokeStyle = p.ink;
  p.x.fillStyle = p.ink;
  p.x.lineWidth = bold ? 20 : 7;
  p.x.lineCap = 'butt';
  p.x.beginPath();
  p.x.arc(x, y - s * 0.95, s * 0.24, 0, Math.PI * 2);
  if (bold) p.x.fill();
  p.x.moveTo(x, y - s * 0.7);
  p.x.lineTo(x, y + s * 0.1);
  p.x.lineTo(x - s * 0.4, y + s * 0.95);
  p.x.moveTo(x, y + s * 0.1);
  p.x.lineTo(x + s * 0.4, y + s * 0.95);
  p.x.moveTo(x - s, y + s * 0.05);
  p.x.lineTo(x, y - s * 0.45);
  p.x.lineTo(x + s, y + s * 0.05);
  p.x.stroke();
}

function circleCard(p: Pen, f: CardFacts) {
  brand(p, WIDTH - EDGE, 60);
  const first = f.people <= 1;
  say(p, first ? 'the first of many' : things(f.people, 'person').replace('persons', 'people'), EDGE, 262, 120);
  say(p, first ? 'to keep human knowledge forever' : 'keep human knowledge forever', EDGE, 346, 60, { weight: 500 });
  const s = 100;
  // With few people the row ends in free places; with many it runs off both sides.
  for (let i = -4; i <= 4; i++) {
    const there = Math.abs(i) * 2 - (i < 0 ? 1 : 0) < f.people;
    p.x.globalAlpha = there ? 1 : 0.22;
    person(p, WIDTH / 2 + i * s * 2, 540, s, i === 0);
  }
  p.x.globalAlpha = 1;
  const size = fit(p, f.name, 900, 56);
  const wide = widthOf(p, f.name, size) + 48;
  solid(p, WIDTH / 2 - wide / 2, 664, wide, 88);
  say(p, f.name, WIDTH / 2, 708 + size * 0.36, size, { align: 'center', color: p.paper });
  footer(p, f);
  say(p, `${things(f.articles, 'article')} so far`, WIDTH - EDGE, HEIGHT - EDGE + 8, 40, { weight: 500, align: 'right' });
}

/** Everything somebody did so far. */
function profileCard(p: Pen, f: CardFacts) {
  const w = f.wallet!;
  drawPicture(p.x, f.seed, 0, 0, HEIGHT, p.ink === BLACK);
  const left = HEIGHT + 64;
  const room = WIDTH - 64 - left;
  brand(p, WIDTH - 64, 60);
  const name = block(p, f.name, room, 2, 92, 48);
  let y = 300 - (name.rows.length - 1) * 40;
  for (const row of name.rows) {
    say(p, row, left, y, name.size);
    y += name.size * 1.1;
  }
  const rows: [string, string][] = [
    [w.articles.toLocaleString('en-US'), `${w.articles === 1 ? 'article' : 'articles'} PERM'd`],
    [weight(w.bytes), 'kept forever'],
    // A place only says something once there are a few others.
    w.wallets > 9 ? [`#${w.place.toLocaleString('en-US')}`, `of ${w.wallets.toLocaleString('en-US')} wallets`] : [w.pieces.toLocaleString('en-US'), w.pieces === 1 ? 'inscription' : 'inscriptions'],
  ];
  y = 420;
  p.x.strokeStyle = p.ink;
  p.x.lineWidth = 3;
  for (const [value, label] of rows) {
    p.x.setLineDash([10, 10]);
    p.x.beginPath();
    p.x.moveTo(left, y);
    p.x.lineTo(WIDTH - 64, y);
    p.x.stroke();
    p.x.setLineDash([]);
    say(p, value, left, y + 82, 68);
    say(p, label, WIDTH - 64, y + 78, 36, { weight: 500, align: 'right' });
    y += 118;
  }
  say(p, clip(p, f.site || `since ${w.since}`, 36, room, 500), left, HEIGHT - 60, 36, { weight: 500 });
}

export const CARDS = [
  { id: 'picture', label: 'picture', draw: pictureCard, black: false },
  { id: 'star', label: 'your star', draw: starCard, black: true },
  { id: 'words', label: 'big words', draw: wordsCard, black: false },
  { id: 'record', label: 'record', draw: recordCard, black: false },
  { id: 'circle', label: 'together', draw: circleCard, black: true },
  { id: 'profile', label: 'profile', draw: profileCard, black: false },
] as const;
export type Card = (typeof CARDS)[number];

export function drawCard(canvas: HTMLCanvasElement, card: Card, facts: CardFacts, black: boolean) {
  canvas.width = WIDTH;
  canvas.height = HEIGHT;
  const x = canvas.getContext('2d')!;
  const p: Pen = { x, ink: black ? WHITE : BLACK, paper: black ? BLACK : WHITE, mark: facts.mark };
  x.fillStyle = p.paper;
  x.fillRect(0, 0, WIDTH, HEIGHT);
  card.draw(p, facts);
}

export function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error('the picture could not be loaded'));
    image.src = src;
  });
}

/** The typeface has to be there before anything is drawn. */
export const loadType = (text: string) =>
  Promise.all([400, 500, 700, 800].map((w) => document.fonts.load(`${w} 40px 'JetBrains Mono Variable'`, `${text}abc…`)));
