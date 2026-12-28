import { describe, expect, it, vi } from 'vitest';
import { isMilestone, latest, type Done } from '../server/latest';

const done = (page: string, by: string, minute: number, to = by): Done => ({
  page,
  by,
  to,
  pieces: 1,
  bytes: 1000,
  at: new Date(Date.UTC(2027, 0, 4, 18, minute)).toISOString(),
  txid: page.padEnd(64, '0'),
});

describe('the latest activity', () => {
  it('puts one payment together and counts articles and people', () => {
    const news = latest([done('B', 'ada', 1), done('A', 'ada', 0), done('C', 'bob', 2), done('D', 'ada', 3)], []);
    expect(news.map((n) => n.kind)).toEqual(['articles', 'articles', 'milestone', 'articles']);
    expect(news[3]).toMatchObject({ by: 'ada', pages: ['A', 'B'], total: 2, person: 1, txid: 'A'.padEnd(64, '0') });
    expect(news[1]).toMatchObject({ by: 'bob', total: 3, person: 2 });
    expect(news[0]).not.toHaveProperty('person');
  });

  it('never mixes two wallets without a name', () => {
    const news = latest([done('A', 'anonymous', 0, 'x'), done('B', 'anonymous', 1, 'y')], []);
    expect(news.filter((n) => n.kind === 'articles')).toHaveLength(2);
    expect(JSON.stringify(news)).not.toContain('"to"');
  });

  it('tells when a topic is complete', () => {
    const news = latest([done('A', 'ada', 0), done('B', 'bob', 1)], [{ name: 'letters', pages: ['A', 'B'] }]);
    expect(news[0]).toMatchObject({ kind: 'topic', topic: 'letters', by: 'bob', articles: 2 });
  });

  it('knows round numbers', () => {
    expect([1, 2, 5, 10, 25, 50, 75, 100, 250, 500, 1000, 1100, 2500].filter(isMilestone)).toEqual([1, 10, 25, 50, 100, 250, 500, 1000, 2500]);
  });

  it('gives lines that stay one line, whatever a name holds', async () => {
    vi.stubGlobal('document', { querySelector: () => null, querySelectorAll: () => [] });
    vi.stubGlobal('matchMedia', () => ({ matches: true }));
    const { lineOf } = await import('../web/src/latest');
    const [, news] = latest([done('Bat', 'a | tx 00\nb', 0)], []);
    expect(lineOf(news!)).toBe(
      `2027-01-04 18:00 UTC | a tx 00 b | PERM'd: Bat | 1 KB, 1 inscription | litecoin | 1 article permanent | new, supporter 1 | tx ${'Bat'.padEnd(64, '0')}`,
    );
  });
});
