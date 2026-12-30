import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { pictureAddress, POCKET_STORE, saveAccount } from '../src/account';
import { squaresOf, starOf } from '../src/picture';

const SOL = '4Nd1mBQtrMJVYVfKf2PJy9NZUZdTAsp7D4xWLs4gDB4T';
const LTC = 'ltc1phaq3lv9ccguwk4wx4djycwhekyeq7rksstnwcw65c6alh6wd2ywsfx7mtt';

describe('the picture of a wallet', () => {
  it('never changes', () => {
    expect(squaresOf(SOL).join('\n')).toMatchSnapshot();
    expect(squaresOf(LTC).join('\n')).toMatchSnapshot();
    expect(squaresOf(LTC.toUpperCase())).toEqual(squaresOf(LTC));
  });

  it('has a star that is even on both sides and never empty', () => {
    for (const seed of ['a', SOL, LTC, '猫']) {
      const star = starOf(seed);
      expect(star).toEqual([...star].reverse());
      expect(star.map((r) => [...r].reverse())).toEqual(star);
      expect(star.flat().filter(Boolean).length).toBeGreaterThan(30);
    }
  });
});

describe('whose picture it is', () => {
  const kept = new Map<string, string>();
  beforeEach(() => {
    kept.clear();
    vi.stubGlobal('localStorage', { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => kept.set(k, v), removeItem: (k: string) => kept.delete(k) });
  });
  afterEach(() => vi.unstubAllGlobals());
  const pocket = (more: object) => kept.set(POCKET_STORE, JSON.stringify({ backedUp: true, address: 'ltc1qpocket', keep: 'ltc1ppocket', ...more }));

  it('stays the one of the solana wallet when its pocket opens', () => {
    expect(pictureAddress()).toBeNull();
    saveAccount({ kind: 'solana', name: 'Phantom', address: SOL });
    expect(pictureAddress()).toBe(SOL);
    pocket({ wallet: 'Phantom', account: SOL });
    expect(pictureAddress()).toBe(SOL);
    kept.delete('perm.account.v1');
    expect(pictureAddress()).toBe(SOL);
  });

  it('is of the pocket only when a backup file opens it', () => {
    pocket({});
    expect(pictureAddress()).toBe('ltc1qpocket');
    pocket({ wallet: 'Phantom' });
    expect(pictureAddress()).toBeNull();
  });
});
