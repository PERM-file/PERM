import { describe, expect, it } from 'vitest';
import { PEOPLE, people, progressLine, Rate, size } from '../src/progress.js';

describe('the twelve people', () => {
  const on = (share: number) => people(share, false).filter((p) => p.on).length;

  it('stands one person up per twelfth, plus the one arriving', () => {
    expect(people(0, false)).toHaveLength(PEOPLE);
    expect(on(0)).toBe(1);
    expect(on(1 / 12)).toBe(2);
    expect(on(0.5)).toBe(7);
    expect(on(0.999)).toBe(12);
    expect(on(1)).toBe(12);
  });

  it('lets only the arriving person wave', () => {
    const row = people(0.3, true);
    expect(row.filter((p) => p.art.includes('\\|/'))).toHaveLength(1);
    expect(row[3]!.art).toContain('\\|/');
    expect(people(0.3, false).some((p) => p.art.includes('\\|/'))).toBe(false);
    expect(people(1, true).some((p) => p.art.includes('\\|/'))).toBe(false);
  });

  it('keeps out-of-range shares in bounds', () => {
    expect(on(-1)).toBe(1);
    expect(on(7)).toBe(12);
  });
});

describe('the progress line', () => {
  it('writes sizes in kb below a megabyte', () => {
    expect(size(512_000)).toBe('512 kb');
    expect(size(2_345_000)).toBe('2.35 mb');
    expect(size(48_600_000)).toBe('48.6 mb');
    expect(size(600_000_000)).toBe('600 mb');
    expect(size(2_500_000_000)).toBe('2.50 gb');
  });

  it('adds speed and time left once there is a rate', () => {
    expect(progressLine(23_400_000, 48_600_000, null)).toBe('23.4 mb of 48.6 mb');
    expect(progressLine(23_400_000, 48_600_000, 5_000_000)).toBe('23.4 mb of 48.6 mb · 5.00 mb/s · about 6 s left');
    expect(progressLine(1_000_000, 600_000_000, 1_000_000)).toBe('1.00 mb of 600 mb · 1.00 mb/s · about 10 min left');
    expect(progressLine(48_600_000, 48_600_000, 5_000_000)).toBe('48.6 mb of 48.6 mb');
  });
});

describe('the rate', () => {
  it('waits for enough time, then measures over a sliding window', () => {
    const r = new Rate(3000);
    expect(r.add(0, 0)).toBeNull();
    expect(r.add(500, 1_000_000)).toBeNull();
    expect(r.add(1000, 2_000_000)).toBe(2_000_000);
    // The early, fast second drops out: from 1 s to 6 s, 1.5 MB went out.
    r.add(5000, 3_000_000);
    expect(r.add(6000, 3_500_000)).toBe(300_000);
  });
});
