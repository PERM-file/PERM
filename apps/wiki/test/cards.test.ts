import { describe, expect, it, vi } from 'vitest';

vi.mock('@fontsource-variable/jetbrains-mono/wght.css', () => ({}));
const { starOf } = await import('../web/src/cards');

describe('the star of a name', () => {
  it('is always the same for the same name, in any case', () => {
    expect(starOf('NightOwl')).toEqual(starOf('nightowl'));
    expect(starOf('nightowl')).not.toEqual(starOf('ada'));
  });

  it('is even on both sides and never empty', () => {
    for (const name of ['a', 'anonymous', 'Ada Lovelace', '猫', '🦉']) {
      const star = starOf(name);
      expect(star).toHaveLength(19);
      expect(star).toEqual([...star].reverse());
      expect(star.map((r) => [...r].reverse())).toEqual(star);
      expect(star.flat().filter(Boolean).length).toBeGreaterThan(30);
    }
  });
});
