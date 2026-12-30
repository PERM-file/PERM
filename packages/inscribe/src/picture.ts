/**
 * The profile picture of a wallet: a star of squares with the letters P E R M
 * around it. It is made from the address alone, so the same wallet has the
 * same picture on every PERM site. Never change how it is drawn: people use
 * their pictures elsewhere.
 */

const BLACK = '#0a0a0a';
const WHITE = '#ffffff';
/** Squares on each side. */
export const SQUARES = 23;

const hash = (a: number, b = 0, c = 0) => {
  let h = Math.imul(a | 0, 374761393) ^ Math.imul(b | 0, 668265263) ^ Math.imul(c | 0, 1274126177);
  h = Math.imul(h ^ (h >>> 13), 1103515245);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
};

const numberOf = (text: string) => {
  let h = 7;
  for (const c of text.toLowerCase()) h = Math.imul(h ^ c.charCodeAt(0), 16777619) >>> 0;
  return h;
};

/** The same text always gives the same star, here and in every PERM video. */
export function starOf(seed: string): boolean[][] {
  const h = numberOf(seed);
  const n = 9;
  const wide = 0.62 + hash(h, 1) * 0.38;
  const rays = 0.3 + hash(h, 2) * 0.45;
  const ringed = hash(h, 3) > 0.45;
  return Array.from({ length: 2 * n + 1 }, (_, row) =>
    Array.from({ length: 2 * n + 1 }, (_, col) => {
      const u = Math.abs(col - n);
      const v = Math.abs(row - n);
      const body = Math.sqrt(u / (n * wide)) + Math.sqrt(v / n) <= 1.06;
      const ray = u === v && u < n * rays;
      const ring = ringed && Math.abs(Math.hypot(u, v) - n * (0.45 + rays * 0.5)) < 0.5;
      return (body || ray || ring) && !(u + v > 1 && hash(h, u, v) < 0.24);
    }),
  );
}

/** Every square of the picture: '#' for the star, a letter, or a space. */
export function squaresOf(address: string): string[] {
  const n = SQUARES;
  const grid = starOf(address);
  const on = (r: number, c: number) => grid[r - 2]?.[c - 2] === true;
  const near = (r: number, c: number) => [-1, 0, 1].some((a) => [-1, 0, 1].some((b) => on(r + a, c + b)));
  const h = numberOf(address);
  const wave = 3 + Math.floor(hash(h, 6) * 4);
  const shape = Math.floor(hash(h, 7) * 4);
  return Array.from({ length: n }, (_, r) =>
    Array.from({ length: n }, (_, c) => {
      if (on(r, c)) return '#';
      const u = Math.abs(c - 11);
      const v = Math.abs(r - 11);
      const d = Math.floor([Math.hypot(u, v), u + v, Math.max(u, v), Math.abs(u - v)][shape]!);
      return near(r, c) || d % wave > 1 || hash(h, u, v) < 0.3 ? ' ' : 'PERM'[(r + c) % 4]!;
    }).join(''),
  );
}

/** Outlines from JetBrains Mono Bold (SIL Open Font License), 1000 units high and centered: no typeface has to load, and every device draws the same. */
const GLYPHS: Record<string, string> = {
  P: 'M-223 0V-730H20Q93 -730 148 -702Q202 -674 232 -624Q262 -573 262 -505Q262 -438 232 -387Q201 -336 147 -308Q93 -280 20 -280H-98V0ZM-98 -393H20Q72 -393 104 -423Q135 -454 135 -505Q135 -557 104 -587Q72 -617 20 -617H-98Z',
  E: 'M-212 0V-730H226V-621H-89V-431H191V-323H-89V-109H226V0Z',
  R: 'M-224 0V-730H7Q80 -730 134 -703Q187 -676 217 -628Q247 -579 247 -513Q247 -441 211 -386Q174 -331 112 -308L257 0H117L-10 -290H-99V0ZM-99 -400H7Q60 -400 90 -429Q120 -458 120 -509Q120 -561 90 -591Q60 -620 7 -620H-99Z',
  M: 'M-244 0V-730H-96L-25 -498Q-14 -463 -7 -434Q0 -405 2 -392Q4 -405 11 -434Q18 -463 28 -498L96 -730H244V0H127V-227Q127 -277 130 -336Q133 -395 137 -454Q141 -513 147 -566Q152 -619 156 -659L58 -314H-56L-157 -659Q-152 -621 -147 -569Q-142 -518 -138 -459Q-133 -401 -130 -341Q-127 -281 -127 -227V0Z',
};
let outlines: Record<string, Path2D> | null = null;

/** `letters: false` for small sizes, where only the star can be read. */
export function drawPicture(x: CanvasRenderingContext2D, address: string, left: number, top: number, size: number, black: boolean, letters = true) {
  outlines ??= Object.fromEntries(Object.entries(GLYPHS).map(([c, d]) => [c, new Path2D(d)]));
  const cell = size / SQUARES;
  x.save();
  x.fillStyle = black ? BLACK : WHITE;
  x.fillRect(left, top, size, size);
  x.fillStyle = black ? WHITE : BLACK;
  squaresOf(address).forEach((line, r) =>
    [...line].forEach((sign, c) => {
      if (sign === '#') {
        // Whole pixels, so that no hairlines show between the squares.
        const [l, t] = [Math.round(c * cell), Math.round(r * cell)];
        x.fillRect(left + l, top + t, Math.round((c + 1) * cell) - l, Math.round((r + 1) * cell) - t);
      } else if (sign !== ' ' && letters) {
        x.save();
        x.globalAlpha = 0.6;
        x.translate(left + (c + 0.5) * cell, top + (r + 0.8) * cell);
        x.scale((cell * 0.95) / 1000, (cell * 0.95) / 1000);
        x.fill(outlines![sign]!);
        x.restore();
      }
    }),
  );
  x.restore();
}

/** Draws the picture on a canvas of its own. */
export function paintPicture(canvas: HTMLCanvasElement, address: string, side: number, { black = true, letters = true } = {}) {
  canvas.width = canvas.height = side;
  drawPicture(canvas.getContext('2d')!, address, 0, 0, side, black, letters);
  return canvas;
}

/** A file for profiles elsewhere. */
export function savePicture(address: string, black: boolean) {
  paintPicture(document.createElement('canvas'), address, 1000, { black }).toBlob((file) => {
    if (!file) return;
    const a = document.createElement('a');
    a.href = URL.createObjectURL(file);
    a.download = `perm-profile-${black ? 'black' : 'white'}.png`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
  }, 'image/png');
}
