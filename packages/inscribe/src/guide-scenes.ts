/**
 * The guide's moving ASCII pictures. A scene draws plain shapes on a stage of
 * 240 x 120 units, as a pure function of time; `play` turns them into
 * characters. Dense areas become ink with pin holes, like the logo.
 */

type Ctx = CanvasRenderingContext2D;
type Point = [number, number];

const RAMP = ' .:-=+*#%@';
const TAU = Math.PI * 2;
const NIGHT = '#0a0a0a';
const DAY = '#ffffff';
const FONT = "ui-monospace,'SF Mono','JetBrains Mono','Cascadia Code',Menlo,Consolas,monospace";

const clamp = (x: number, a = 0, b = 1) => Math.max(a, Math.min(b, x));
const ease = (a: number, b: number, x: number) => {
  const k = clamp((x - a) / (b - a));
  return k * k * (3 - 2 * k);
};
const mix = (a: number, b: number, k: number) => a + (b - a) * k;
/** The same random number every time for the same input. */
const rnd = (a: number, b = 0) => {
  const s = Math.sin(a * 127.1 + b * 311.7) * 43758.5453;
  return s - Math.floor(s);
};

// --- shapes ------------------------------------------------------------------------------------

const path = (c: Ctx, pts: Point[]) => {
  c.beginPath();
  pts.forEach(([x, y], i) => (i ? c.lineTo(x, y) : c.moveTo(x, y)));
  c.closePath();
};
/** Removes what `f` draws from what is there already. */
const cut = (c: Ctx, f: () => void) => {
  c.save();
  c.globalCompositeOperation = 'destination-out';
  c.globalAlpha = 1;
  f();
  c.restore();
};
const at = (c: Ctx, x: number, y: number, f: () => void, turn = 0, size = 1) => {
  c.save();
  c.translate(x, y);
  c.rotate(turn);
  c.scale(size, size);
  f();
  c.restore();
};
function star(c: Ctx, x: number, y: number, b: number, turn = 1) {
  const a = Math.max(1.1, b * 0.56 * Math.abs(turn));
  const bend = (sx: number, sy: number, px: number, py: number) => c.quadraticCurveTo(x + sx * a * 0.1, y + sy * b * 0.1, x + px, y + py);
  c.beginPath();
  c.moveTo(x, y - b);
  bend(1, -1, a, 0);
  bend(1, 1, 0, b);
  bend(-1, 1, -a, 0);
  bend(-1, -1, 0, -b);
  c.fill();
}
/* a file: folded corner, a small picture and lines */
function sheet(c: Ctx, w = 40, h = 52, picture = true) {
  const f = w * 0.28,
    x = -w / 2,
    y = -h / 2,
    p: Point[] = [
      [x, y],
      [x + w - f, y],
      [x + w, y + f],
      [x + w, y + h],
      [x, y + h],
    ];
  cut(c, () => {
    path(
      c,
      p.map(([a, b]) => [a * 1.08, b * 1.08]),
    );
    c.fill();
  });
  path(c, p);
  c.fill();
  cut(c, () => {
    c.lineWidth = 2;
    path(c, [
      [x + w - f, y],
      [x + w - f, y + f],
      [x + w, y + f],
    ]);
    c.stroke();
    if (picture) {
      c.fillRect(x + w * 0.16, y + h * 0.34, w * 0.68, h * 0.3);
    }
    for (let i = 0; i < (picture ? 2 : 5); i++)
      c.fillRect(x + w * 0.16, y + h * ((picture ? 0.74 : 0.36) + i * 0.12), w * (i % 2 ? 0.45 : 0.68), 2.2);
  });
  if (picture) {
    path(c, [
      [x + w * 0.18, y + h * 0.63],
      [x + w * 0.38, y + h * 0.44],
      [x + w * 0.52, y + h * 0.56],
      [x + w * 0.64, y + h * 0.48],
      [x + w * 0.82, y + h * 0.63],
    ]);
    c.fill();
  }
}
function cube(c: Ctx, x: number, y: number, s: number, a: number[] = [0.95, 0.5, 0.24]) {
  const h = s * 0.56,
    v = s * 1.05,
    top: Point[] = [
      [x, y - h],
      [x + s, y],
      [x, y + h],
      [x - s, y],
    ],
    left: Point[] = [
      [x - s, y],
      [x, y + h],
      [x, y + h + v],
      [x - s, y + v],
    ],
    right: Point[] = [
      [x + s, y],
      [x, y + h],
      [x, y + h + v],
      [x + s, y + v],
    ];
  for (const [i, p] of [top, left, right].entries()) {
    cut(c, () => {
      path(c, p);
      c.fill();
    });
    c.globalAlpha = a[i]!;
    path(c, p);
    c.fill();
  }
  c.globalAlpha = 1;
  cut(c, () => {
    c.lineWidth = 1.6;
    c.beginPath();
    c.moveTo(x - s, y);
    c.lineTo(x, y + h);
    c.lineTo(x + s, y);
    c.moveTo(x, y + h);
    c.lineTo(x, y + h + v);
    c.stroke();
  });
}
function coin(c: Ctx, x: number, y: number, r: number, kind: 'ltc' | 'sol', turn = 1) {
  at(c, x, y, () => {
    c.scale(Math.max(0.12, Math.abs(turn)), 1);
    cut(c, () => {
      c.beginPath();
      c.arc(0, 0, r * 1.14, 0, TAU);
      c.fill();
    });
    c.beginPath();
    c.arc(0, 0, r, 0, TAU);
    c.fill();
    if (Math.abs(turn) < 0.35) return;
    cut(c, () => {
      c.lineWidth = r * 0.22;
      c.scale(1.12, 1.12);
      c.lineCap = 'butt';
      if (kind === 'sol')
        for (let i = -1; i < 2; i++) {
          const y0 = i * r * 0.4,
            k = i ? 1 : -1;
          path(c, [
            [-r * 0.5 + k * r * 0.1, y0 - r * 0.13],
            [r * 0.5 + k * r * 0.1, y0 - r * 0.13],
            [r * 0.5 - k * r * 0.1, y0 + r * 0.13],
            [-r * 0.5 - k * r * 0.1, y0 + r * 0.13],
          ]);
          c.fill();
        }
      else {
        c.beginPath();
        c.moveTo(r * 0.08, -r * 0.62);
        c.lineTo(-r * 0.2, r * 0.46);
        c.lineTo(r * 0.48, r * 0.46);
        c.moveTo(-r * 0.46, r * 0.12);
        c.lineTo(r * 0.28, -r * 0.16);
        c.stroke();
      }
    });
  });
}
const ring = (c: Ctx, x: number, y: number, r: number, a: number, flat = 0.32, w = 2.4) => {
  if (a <= 0) return;
  c.save();
  c.globalAlpha = a;
  c.lineWidth = w;
  c.beginPath();
  c.ellipse(x, y, r, r * flat, 0, 0, TAU);
  c.stroke();
  c.restore();
};
function dust(c: Ctx, t: number, box: { x: number; y: number; w: number; h: number }) {
  for (let i = 0; i < 70; i++) {
    const y = box.y + ((((rnd(i, 2) * box.h - t * (2 + rnd(i, 3) * 5)) % box.h) + box.h) % box.h);
    c.globalAlpha = 0.2 + 0.35 * rnd(i, 5) * (1 + Math.sin(t * 2 + i));
    c.fillRect(box.x + rnd(i, 1) * box.w, y, 1.6, 2);
  }
  c.globalAlpha = 1;
}
const crowd = (c: Ctx, x: number, y: number, h: number, people: CanvasImageSource | null) => {
  const k = h / 320;
  c.save();
  c.beginPath();
  c.rect(x - 160 * k, y + 106 * k, 154 * k, h);
  c.rect(x + 5 * k, y + 106 * k, 160 * k, h);
  c.rect(x - 7 * k, y + 160 * k, 14 * k, h);
  c.clip();
  if (people) c.drawImage(people, x - 159 * k, y, 318 * k, h);
  c.restore();
};
function book(c: Ctx, x: number, y: number, s: number, t: number) {
  at(
    c,
    x,
    y,
    () => {
      const side = (k: number, lift = 0, a = 1) => {
        cut(c, () => {
          c.beginPath();
          c.moveTo(0, 0);
          c.quadraticCurveTo(k * 24, -13 - lift, k * 50, -4 - lift * 1.6);
          c.lineTo(k * 50, 32 - lift * 1.6);
          c.quadraticCurveTo(k * 24, 23 - lift, 0, 36);
          c.closePath();
          c.lineWidth = 3;
          c.stroke();
          c.fill();
        });
        c.globalAlpha = a;
        c.fill();
        c.globalAlpha = 1;
      };
      const lines = (k: number, lift: number) =>
        cut(c, () => {
          c.lineWidth = 2;
          for (let i = 0; i < 4; i++) {
            c.beginPath();
            c.moveTo(k * 7, 4 + i * 7 - lift * 0.3);
            c.quadraticCurveTo(k * 24, -5 + i * 7 - lift, k * (i === 3 ? 30 : 43), (i === 3 ? 0 : 3) + i * 7 - lift * 1.5);
            c.stroke();
          }
        });
      side(-1);
      lines(-1, 0);
      side(1);
      lines(1, 0);
      const p = (t % 2.8) / 2.1;
      if (p < 1) {
        const k = Math.cos(p * Math.PI);
        side(Math.abs(k) < 0.06 ? 0.06 : k, Math.sin(p * Math.PI) * 17, 0.55);
      }
    },
    0,
    s,
  );
}

export interface Scene {
  /** The moment shown to people who asked for less motion. */
  still: number;
  /** What a screen reader says. */
  say: string;
  /** Seconds until the night turns to day. */
  dawn?: number;
  draw(c: Ctx, t: number, people: CanvasImageSource | null): void;
}

const LAND = { still: 4, dawn: 1.2, say: 'A star lands above a circle of people holding hands, and night turns to day' };
function land(c: Ctx, t: number, people: CanvasImageSource | null, middle: () => void) {
  const y = mix(-40, 27, ease(0.1, 1.2, t)) + (t > 1.2 ? Math.sin((t - 1.2) * 1.6) * 1.8 : 0),
    h = 128;
  for (let i = 0; i < 3; i++) {
    const k = (t * 0.28 + i / 3) % 1;
    ring(c, 120, 88, 30 + k * 110, 0.4 * (1 - k), 0.3, 2);
  }
  cut(c, () => crowd(c, 120, -8, h, people));
  crowd(c, 120, -8, h, people);
  cut(c, () => {
    c.beginPath();
    c.ellipse(120, y, 14, 25, 0, 0, TAU);
    c.fill();
  });
  star(c, 120, y, 25, t < 1.2 ? 1 : Math.cos((t - 1.2) * 0.9));
  middle();
}

export const SCENES = {
  /* a globe of computers that all keep a copy */
  globe: {
    still: 2,
    say: 'A turning globe of dots with a star above it',
    draw(c: Ctx, t: number) {
      const R = 47,
        X = 120,
        Y = 66,
        tilt = 0.38;
      {
        const l = c.createRadialGradient(X - 20, Y - 22, 4, X, Y, R);
        l.addColorStop(0, 'rgba(0,0,0,0.34)');
        l.addColorStop(0.75, 'rgba(0,0,0,0.1)');
        l.addColorStop(1, 'rgba(0,0,0,0.3)');
        c.save();
        c.fillStyle = l;
        c.beginPath();
        c.arc(X, Y, R, 0, TAU);
        c.fill();
        c.restore();
      }
      const spot = (la: number, lo: number): [number, number, number] => {
        const x = Math.cos(la) * Math.sin(lo),
          y = Math.sin(la),
          z = Math.cos(la) * Math.cos(lo);
        return [X + x * R, Y - (y * Math.cos(tilt) - z * Math.sin(tilt)) * R, y * Math.sin(tilt) + z * Math.cos(tilt)];
      };
      for (let la = -75; la <= 75; la += 15) {
        const n = Math.round(24 * Math.cos(la / 57.3));
        for (let i = 0; i < n; i++) {
          const [x, y, z] = spot(la / 57.3, (i / n) * TAU + t * 0.45);
          if (z > 0) {
            c.globalAlpha = 0.35 + 0.65 * z;
            c.fillRect(x - 1.5, y - 1.5, 3, 3);
          }
        }
      }
      const nodes = [
        [50, 10],
        [20, 60],
        [-12, 20],
        [38, 120],
        [-30, 100],
        [5, 170],
        [55, 220],
        [-22, 230],
        [22, 280],
        [-38, 320],
        [0, 330],
      ].map(([a, b]) => spot(a! / 57.3, b! / 57.3 + t * 0.45));
      c.lineWidth = 1.7;
      nodes.forEach((a, i) =>
        nodes.forEach((b, j) => {
          if (j > i && a[2] > 0.1 && b[2] > 0.1 && (i + j) % 2) {
            c.globalAlpha = 0.95;
            c.beginPath();
            c.moveTo(a[0], a[1]);
            c.quadraticCurveTo(X + ((a[0] + b[0]) / 2 - X) * 1.25, Y + ((a[1] + b[1]) / 2 - Y) * 1.25, b[0], b[1]);
            c.stroke();
          }
        }),
      );
      nodes.forEach(([x, y, z], i) => {
        if (z > 0) {
          c.globalAlpha = 1;
          const r = 3 + (Math.sin(t * 3 + i * 2) > 0.3 ? 1.6 : 0);
          cut(c, () => {
            c.beginPath();
            c.arc(x, y, r + 2, 0, TAU);
            c.fill();
          });
          c.beginPath();
          c.arc(x, y, r, 0, TAU);
          c.fill();
        }
      });
      for (let i = 0; i < 3; i++) {
        const k = (t * 0.3 + i / 3) % 1;
        ring(c, X, Y, R + 6 + k * 65, 0.55 * (1 - k), 0.4, 2);
      }
      cut(c, () => {
        c.beginPath();
        c.ellipse(X, 17, 10, 18, 0, 0, TAU);
        c.fill();
      });
      star(c, X, 17, 17, Math.cos(t * 1.1));
    },
  },
  /* the file falls into the box, then a line looks through it */
  drop: {
    still: 2.6,
    say: 'A file falls into a dashed box and is looked through by a moving line',
    draw(c: Ctx, t: number) {
      const u = t % 5.4,
        y = mix(-46, 62, ease(0, 0.9, u)) + (u > 0.9 && u < 1.4 ? Math.sin((u - 0.9) * 12.6) * 3 * (1.4 - u) : 0),
        out = ease(4.7, 5.3, u);
      c.lineWidth = 2.6;
      c.setLineDash([8, 6]);
      c.lineDashOffset = -t * 7;
      c.strokeRect(44, 12, 152, 98);
      c.setLineDash([]);
      at(c, 120, y - out * 120, () => sheet(c, 54, 70), Math.sin(u * 5) * 0.13 * (1 - ease(0.5, 1.1, u)));
      if (u > 1.4 && u < 4.5) {
        const v = 26 + 70 * (0.5 - 0.5 * Math.cos((u - 1.4) * 2.03 * 2));
        cut(c, () => c.fillRect(78, v - 3.4, 84, 7));
        c.fillRect(74, v - 1.6, 92, 3.2);
        for (let i = 0; i < 9; i++) {
          c.globalAlpha = 0.7 * rnd(i, Math.floor(t * 9));
          c.fillRect(60 + rnd(i, 4) * 120, v - 9 + rnd(i, Math.floor(t * 7)) * 18, 2.4, 2.4);
        }
        c.globalAlpha = 1;
      }
      if (u > 1.1)
        for (const [i, x] of [57, 183].entries()) {
          const k = ease(3.9 + i * 0.15, 4.2 + i * 0.15, u) * (1 - out);
          if (k) star(c, x, 34 + i * 54, 13 * k, Math.cos(t * 2));
        }
    },
  },
  /* a fingerprint is taken, the file stays outside, a star seals it */
  proof: {
    still: 3.4,
    say: 'A fingerprint is drawn next to a file and sealed with a star',
    draw(c: Ctx, t: number) {
      const u = t % 6,
        k = ease(0.4, 2.6, u) * (1 - ease(5.5, 6, u));
      at(c, 52, 62 + Math.sin(t * 1.6) * 2, () => sheet(c, 50, 66));
      for (let i = 0; i < 7; i++) {
        const x = 84 + ((t * 26 + i * 9) % 46);
        c.globalAlpha = 0.8 * (1 - Math.abs(x - 107) / 24);
        c.fillRect(x, 60 + Math.sin(i * 9) * 10, 3, 3);
      }
      c.globalAlpha = 1;
      c.lineWidth = 3;
      c.lineCap = 'round';
      for (let i = 0; i < 6; i++) {
        const r = 4 + i * 7,
          len = TAU * (i < 1 ? 1 : 0.78),
          a0 = Math.PI * 0.62 + (i % 2 ? 0.5 : 0);
        c.beginPath();
        c.ellipse(164, 62 + i * 0.8, r * 0.8, r * 1.14, 0, a0, a0 + len * clamp(k * 1.7 - i * 0.12));
        c.stroke();
      }
      const s = ease(2.7, 3.1, u) * (1 - ease(5.5, 6, u));
      if (s) {
        const b = mix(56, 25, s);
        cut(c, () => star(c, 199, 88, b * 1.35));
        star(c, 199, 88, b, Math.cos(Math.max(0, u - 3.1) * 1.4));
        ring(c, 199, 88, 20 + (u - 3.1) * 45, u > 3.1 ? 0.7 - (u - 3.1) * 0.6 : 0, 0.9);
      }
    },
  },
  /* the file becomes a link in the chain */
  chain: {
    still: 2.3,
    say: 'A file drops into a moving chain of blocks',
    draw(c: Ctx, t: number) {
      const P = 62,
        u = t % 4,
        move = ease(2.6, 3.8, u) * P;
      const x0 = 120;
      c.lineWidth = 5;
      c.globalAlpha = 0.7;
      c.setLineDash([7, 5]);
      c.beginPath();
      c.moveTo(-60, 84);
      c.lineTo(300, 84);
      c.stroke();
      c.setLineDash([]);
      c.globalAlpha = 1;
      for (let i = -3; i <= 3; i++) {
        const x = x0 + i * P - move,
          now = i === 0;
        const bump = now ? Math.sin(clamp((u - 1.5) / 0.5) * Math.PI) * 5 : 0;
        cube(c, x, 68 + bump, 23, i <= 0 && !(now && u < 1.5) ? [0.98, 0.55, 0.28] : [0.3, 0.16, 0.08]);
        if (i < 0 || (now && u > 1.6)) cut(c, () => star(c, x - 11.5, 91 + bump, 8, 1));
      }
      if (u < 1.55) {
        const y = mix(-34, 50, ease(0.1, 1.5, u)),
          s = mix(1, 0.35, ease(1, 1.5, u));
        c.save();
        c.beginPath();
        c.rect(0, -60, 240, 128);
        c.clip();
        at(c, x0, y, () => sheet(c, 38, 50), 0, s);
        c.restore();
      }
      if (u > 1.5 && u < 2.7) {
        ring(c, x0, 68, 20 + (u - 1.5) * 70, 0.8 - (u - 1.5) * 0.7);
      }
      star(c, x0, 18, u < 1.5 ? 0.01 : 15 * ease(1.5, 1.9, u) * (1 - ease(2.6, 3, u)), Math.cos(t * 3));
    },
  },
  /* litecoin goes straight from the visitor's wallet to the network */
  coins: {
    still: 1.3,
    say: 'Coins fly from a wallet into a block',
    draw(c: Ctx, t: number) {
      cube(c, 190, 52 + Math.sin(t * 2.4) * 1.6, 29);
      for (let i = 0; i < 3; i++) {
        const k = (t * 0.36 + i / 3) % 1,
          x = mix(62, 188, k),
          y = 56 - Math.sin(k * Math.PI) * 34;
        c.globalAlpha = 1;
        const s = 1 - ease(0.86, 1, k) * 0.7;
        coin(c, x, y, 17 * s, 'ltc', Math.abs(Math.cos(k * 6.3)) * 0.55 + 0.45);
      }
      at(c, 50, 74, () => {
        cut(c, () => {
          c.fillRect(-40, -26, 80, 56);
        });
        c.globalAlpha = 0.55;
        c.beginPath();
        c.roundRect(-34, -30, 62, 16, 4);
        c.fill();
        c.globalAlpha = 1;
        cut(c, () => {
          c.beginPath();
          c.roundRect(-38, -23, 76, 52, 6);
          c.fill();
        });
        c.beginPath();
        c.roundRect(-36, -21, 72, 48, 6);
        c.fill();
        cut(c, () => {
          c.beginPath();
          c.roundRect(12, -5, 26, 17, 4);
          c.fill();
        });
        c.beginPath();
        c.arc(22, 3.5, 4.4, 0, TAU);
        c.fill();
      });
    },
  },
  /* SOL turns into litecoin on the way into the pocket */
  pocket: {
    still: 2.2,
    say: 'Solana coins turn into Litecoin coins and land in a pocket',
    draw(c: Ctx, t: number) {
      const land = ((t * 0.42) % (1 / 3)) * 3,
        bump = Math.sin(clamp(land * 4) * Math.PI) * 2.4;
      c.lineWidth = 2;
      c.globalAlpha = 0.75;
      c.setLineDash([3, 5]);
      c.lineDashOffset = -t * 9;
      c.beginPath();
      c.moveTo(104, 4);
      c.lineTo(104, 112);
      c.stroke();
      c.setLineDash([]);
      c.globalAlpha = 1;
      for (let i = 0; i < 3; i++) {
        const k = (t * 0.42 + i / 3) % 1,
          x = mix(8, 174, k),
          y = 36 - Math.sin(clamp(k / 0.8) * Math.PI) * 14 + ease(0.74, 1, k) * 48,
          turn = Math.abs(x - 104) < 17 ? (x - 104) / 17 || 0.1 : 1;
        coin(c, x, y, 18, x < 104 ? 'sol' : 'ltc', turn);
      }
      at(c, 174, 78 + bump, () => {
        const p = () => {
          c.beginPath();
          c.moveTo(-38, -24);
          c.lineTo(38, -24);
          c.lineTo(38, 14);
          c.lineTo(0, 36);
          c.lineTo(-38, 14);
          c.closePath();
        };
        cut(c, () => {
          p();
          c.lineWidth = 4;
          c.stroke();
          c.fill();
        });
        p();
        c.fill();
        cut(c, () => {
          c.lineWidth = 1.8;
          c.setLineDash([5, 3.4]);
          c.beginPath();
          c.moveTo(-32, -13);
          c.lineTo(32, -13);
          c.moveTo(-32, -8);
          c.lineTo(-32, 10.5);
          c.lineTo(0, 29);
          c.lineTo(32, 10.5);
          c.lineTo(32, -8);
          c.stroke();
          c.setLineDash([]);
          star(c, 0, 6, 14);
        });
      });
    },
  },
  /* the star lands in the circle and night turns to day */
  file: {
    ...LAND,
    draw: (c: Ctx, t: number, people: CanvasImageSource | null) =>
      land(c, t, people, () => at(c, 120, 77 + Math.sin(t * 1.5), () => sheet(c, 15, 20, false))),
  },
  circle: {
    ...LAND,
    draw: (c: Ctx, t: number, people: CanvasImageSource | null) =>
      land(c, t, people, () => {
        cut(c, () => c.fillRect(100, 66, 40, 22));
        book(c, 120, 74, 0.4, t);
      }),
  },
  /* a book whose letters rise to the star */
  book: {
    still: 1,
    say: 'An open book turns its pages while letters rise to a star',
    draw(c: Ctx, t: number) {
      c.textAlign = 'center';
      c.font = `800 13px ${FONT}`;
      for (let i = 0; i < 22; i++) {
        const k = (t * 0.17 + rnd(i, 8)) % 1,
          x = 120 + (rnd(i, 9) - 0.5) * mix(100, 4, k ** 1.4) + Math.sin(t + i) * 3;
        c.globalAlpha = clamp(k * 5) * clamp((1 - k) * 5) * 0.9;
        c.fillText('PERMWIKIAEONSΩ山д5'[i % 17]!, x, mix(72, 26, k));
      }
      c.globalAlpha = 1;
      book(c, 120, 74, 1.12, t);
      cut(c, () => {
        c.beginPath();
        c.ellipse(120, 19, 13, 20, 0, 0, TAU);
        c.fill();
      });
      star(c, 120, 19, 19, Math.cos(t * 1.1));
    },
  },
  /* a lens wanders over a wall of articles */
  pick: {
    still: 2.9,
    say: 'A frame moves over many articles and marks some with a star',
    draw(c: Ctx, t: number) {
      const W = 34,
        H = 34,
        order = [
          [1, 1],
          [3, 0],
          [5, 1],
          [4, 2],
          [2, 2],
          [2, 0],
        ] as Point[],
        u = t / 1.3,
        n = Math.floor(u) % 6,
        k = ease(0, 0.55, u % 1),
        a = order[(n + 5) % 6]!,
        b = order[n]!;
      for (let r = 0; r < 3; r++)
        for (let q = 0; q < 7; q++) {
          const x = 4 + q * W,
            y = 8 + r * H + 2,
            step = order.findIndex(([m, l]) => m === q && l === r),
            on = step >= 0 && (step < n || (step === n && u % 1 > 0.6));
          c.globalAlpha = on ? 1 : 0.3;
          c.fillRect(x, y, W - 7, H - 7);
          c.globalAlpha = 1;
          cut(c, () => {
            if (on) star(c, x + 13.5, y + 13.5, 12, 1);
            else {
              c.globalAlpha = 0.9;
              c.fillRect(x + 4, y + 4, 8, 8);
              c.fillRect(x + 15, y + 5, 8, 2);
              c.fillRect(x + 15, y + 9.5, 6, 2);
              c.fillRect(x + 4, y + 16, 19, 2);
              c.fillRect(x + 4, y + 21, 14, 2);
            }
          });
        }
      const x = mix(a[0], b[0], k) * W + 4 + 13.5,
        y = mix(a[1], b[1], k) * H + 10 + 13.5;
      cut(c, () => {
        c.lineWidth = 7;
        c.strokeRect(x - 19, y - 19, 38, 38);
      });
      c.lineWidth = 3;
      c.strokeRect(x - 19, y - 19, 38, 38);
    },
  },
  /* a name is written under an article */
  name: {
    still: 2.8,
    say: 'A name is typed under an article and gets its own star',
    draw(c: Ctx, t: number) {
      const u = t % 5.5,
        word = 'your name',
        n = Math.floor(clamp((u - 0.4) / 1.7) * word.length);
      c.globalAlpha = 0.5;
      for (let i = 0; i < 4; i++) c.fillRect(70, 12 + i * 10, [122, 110, 118, 70][i]!, 3.4);
      c.globalAlpha = 1;
      c.fillRect(20, 11, 40, 36);
      cut(c, () => {
        path(c, [
          [23, 44],
          [35, 25],
          [43, 36],
          [49, 30],
          [57, 44],
        ]);
        c.fill();
      });
      c.font = `800 31px ${FONT}`;
      c.textAlign = 'left';
      c.textBaseline = 'middle';
      const w = c.measureText('x').width;
      c.fillText(word.slice(0, n), 20, 82);
      if (n < word.length || Math.sin(t * 6) > 0) c.fillRect(20 + n * w + 1, 68, 3.6, 28);
      c.lineWidth = 2;
      c.setLineDash([5, 4]);
      c.beginPath();
      c.moveTo(20, 104);
      c.lineTo(220, 104);
      c.stroke();
      c.setLineDash([]);
      const s = ease(2.2, 2.6, u) * (1 - ease(5.1, 5.5, u));
      if (s) star(c, 208, 78, 23 * s, Math.cos((u - 2.6) * 1.5));
    },
  },
} satisfies Record<string, Scene>;

export type SceneName = keyof typeof SCENES;

// --- shapes to characters ------------------------------------------------------------------------

/** One tile per density, in one colour. The last one is ink with a pin hole. */
const atlases = new Map<string, HTMLCanvasElement>();
function atlas(w: number, h: number, ink: string): HTMLCanvasElement {
  const key = `${w} ${h} ${ink}`;
  const known = atlases.get(key);
  if (known) return known;
  const tiles = document.createElement('canvas');
  tiles.width = w * 11;
  tiles.height = h;
  const c = tiles.getContext('2d')!;
  c.fillStyle = ink;
  c.textAlign = 'center';
  c.textBaseline = 'middle';
  c.font = `700 ${w * 1.66}px ${FONT}`;
  for (let i = 1; i < 10; i++) c.fillText(RAMP[i]!, (i + 0.5) * w, h * 0.54);
  c.fillRect(w * 10, 0, w, h);
  c.globalCompositeOperation = 'destination-out';
  c.beginPath();
  c.arc(w * 10.5, h / 2, Math.max(0.45, w * 0.15), 0, TAU);
  c.fill();
  if (atlases.size > 12) atlases.clear();
  atlases.set(key, tiles);
  return tiles;
}

let scratch: Ctx | undefined;

function render(el: HTMLCanvasElement, scene: Scene, t: number, people: CanvasImageSource | null) {
  const dpr = Math.min(2, devicePixelRatio || 1);
  const W = Math.round(el.clientWidth * dpr);
  const H = Math.round(el.clientHeight * dpr);
  if (!W || !H) return;
  if (el.width !== W || el.height !== H) {
    el.width = W;
    el.height = H;
  }
  // Characters stay small enough for the picture and large enough to be seen as characters.
  const w = Math.max(3, Math.round(W / clamp(W / dpr / 4, 118, 170)));
  const h = Math.round(w * 1.7);
  const cols = Math.ceil(W / w);
  const rows = Math.ceil(H / h);

  const c = (scratch ??= document.createElement('canvas').getContext('2d', { willReadFrequently: true })!);
  c.canvas.width = cols * 2;
  c.canvas.height = rows * 3;
  const k = Math.min(W / 240, H / 120) * 0.98;
  const left = (W - 240 * k) / 2;
  const top = (H - 120 * k) / 2;
  c.setTransform((2 / w) * k, 0, 0, (3 / h) * k, (2 / w) * left, (3 / h) * top);
  c.save();
  dust(c, t, { x: -left / k, y: -top / k, w: W / k, h: H / k });
  scene.draw(c, t, people);
  c.restore();
  const ink = c.getImageData(0, 0, cols * 2, rows * 3).data;

  const g = el.getContext('2d')!;
  const white = atlas(w, h, DAY);
  const black = atlas(w, h, NIGHT);
  // Daylight spreads as a circle from where the star landed.
  const reach = scene.dawn === undefined ? 0 : Math.max(0, t - scene.dawn) * W * 0.9;
  const bright = reach > W * 1.2;
  g.fillStyle = bright ? DAY : NIGHT;
  g.fillRect(0, 0, W, H);
  g.fillStyle = DAY;
  for (let r = 0; r < rows; r++) {
    for (let q = 0; q < cols; q++) {
      let v = 0;
      for (let j = 0; j < 3; j++) for (let i = 0; i < 2; i++) v += ink[((r * 3 + j) * cols * 2 + q * 2 + i) * 4 + 3]!;
      v /= 6 * 255;
      const x = q * w;
      const y = r * h;
      const day = bright || (reach > 0 && Math.hypot(x + w / 2 - W / 2, y + h / 2 - top - 27 * k) < reach);
      if (day && !bright) g.fillRect(x, y, w, h);
      const n = v > 0.9 ? 10 : Math.round(v * 9.4);
      if (n) g.drawImage(day ? black : white, n * w, 0, w, h, x, y, w, h);
    }
  }
}

/** The people of the logo, drawn a few times with small shifts so that the pin holes close. */
let crowdOf: HTMLCanvasElement | null = null;
let asked = false;
function loadPeople() {
  if (asked) return;
  asked = true;
  const logo = new Image();
  logo.onload = () => {
    const solid = document.createElement('canvas');
    solid.width = 318;
    solid.height = 320;
    const c = solid.getContext('2d')!;
    for (const [x, y] of [
      [0, 0],
      [1, 0],
      [-1, 0],
      [0, 1],
      [0, -1],
    ] as Point[])
      c.drawImage(logo, x, y, 318, 320);
    crowdOf = solid;
  };
  // Both sites serve the logo here. Without it the star lands alone.
  logo.src = '/logo.png';
}

/** Plays scenes in a canvas. Call the result with a scene's name, or with null to stop. */
export function player(el: HTMLCanvasElement): (name: SceneName | null) => void {
  const calm = matchMedia('(prefers-reduced-motion: reduce)');
  let scene: Scene | null = null;
  let from = 0;
  let last = 0;
  let frame = 0;
  loadPeople();
  el.setAttribute('role', 'img');
  const tick = (now: number) => {
    if (!scene || !el.isConnected) return void (frame = 0);
    frame = requestAnimationFrame(tick);
    // About 22 pictures a second: enough for characters, easy on phones.
    if (now - last < 45) return;
    last = now;
    render(el, scene, calm.matches ? scene.still : Math.max(0, now - from) / 1000, crowdOf);
  };
  return (name) => {
    scene = name && SCENES[name];
    if (!scene) return;
    from = performance.now();
    last = 0;
    el.setAttribute('aria-label', scene.say);
    if (!frame) frame = requestAnimationFrame(tick);
  };
}
