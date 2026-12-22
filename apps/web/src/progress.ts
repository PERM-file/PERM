/**
 * The upload progress figure: twelve people, one for each twelfth of the file.
 * Each one stands up in full colour as their part arrives; the next one waves.
 */
export const PEOPLE = 12;

const STANDING = ' o \n/|\\\n/ \\';
const WAVING = ' o \n\\|/\n/ \\';

export interface Person {
  art: string;
  /** Arrived, or arriving now: drawn in full colour. */
  on: boolean;
}

export function people(share: number, wave: boolean): Person[] {
  const s = Math.min(1, Math.max(0, share));
  const arrived = s >= 1 ? PEOPLE : Math.floor(s * PEOPLE);
  return Array.from({ length: PEOPLE }, (_, i) => {
    const arriving = i === arrived;
    return { art: arriving && wave ? WAVING : STANDING, on: i < arrived || arriving };
  });
}

/** "23.4 mb", "512 kb": file sizes as the progress line shows them. */
export function size(bytes: number): string {
  if (bytes < 1_000_000) return `${Math.round(bytes / 1000)} kb`;
  const mb = bytes / 1_000_000;
  if (mb >= 1000) return `${(mb / 1000).toFixed(2)} gb`;
  return `${mb.toFixed(mb < 10 ? 2 : mb < 100 ? 1 : 0)} mb`;
}

/**
 * "23.4 mb of 48.6 mb · 5.1 mb/s · about 5 s left". Speed and time appear
 * once there is a rate to go on.
 */
export function progressLine(done: number, total: number, bytesPerSecond: number | null): string {
  const parts = [`${size(Math.min(done, total))} of ${size(total)}`];
  if (bytesPerSecond && bytesPerSecond > 0 && done < total) {
    parts.push(`${size(bytesPerSecond)}/s`);
    const left = Math.ceil((total - done) / bytesPerSecond);
    parts.push(left < 90 ? `about ${left} s left` : `about ${Math.round(left / 60)} min left`);
  }
  return parts.join(' · ');
}

/** Bytes per second over the last few seconds of samples. */
export class Rate {
  private samples: [number, number][] = [];

  constructor(private windowMs = 3000) {}

  add(atMs: number, bytes: number): number | null {
    this.samples.push([atMs, bytes]);
    while (this.samples.length > 2 && atMs - this.samples[1]![0] > this.windowMs) this.samples.shift();
    const [t0, b0] = this.samples[0]!;
    const elapsed = atMs - t0;
    if (elapsed < 700) return null;
    return ((bytes - b0) * 1000) / elapsed;
  }
}
