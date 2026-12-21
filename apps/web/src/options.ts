import type { JsonQuote } from './api';

export type OptionKey = 'proof' | 'store' | 'bitcoin';

export interface KeepOption {
  key: OptionKey;
  title: string;
  lines: string[];
  quote: JsonQuote;
  /** False until the route's roadmap phase ships. */
  available: boolean;
}

const TRUSTED = new Set(['A', 'A-']);

/**
 * Turn every network's quote into at most three plain choices:
 * a free proof, the cheapest trusted permanent storage, and Bitcoin.
 */
export function keepOptions(quotes: JsonQuote[]): KeepOption[] {
  const out: KeepOption[] = [];

  const proof = quotes.find((q) => q.route === 'anchor');
  if (proof) {
    out.push({
      key: 'proof',
      title: 'free proof',
      lines: ['proves this exact file existed today.', 'your file stays private, with you.'],
      quote: proof,
      available: true,
    });
  }

  const storing = quotes.filter((q) => q.fits && q.info.storesFile && TRUSTED.has(q.info.grade));
  const cheapest = [...storing].sort((a, b) => a.totalUsd - b.totalUsd)[0];
  const bitcoin = storing.find((q) => q.route === 'bitcoin');

  if (cheapest && cheapest.route !== 'bitcoin') {
    out.push({
      key: 'store',
      title: 'permanent storage',
      lines: [`your file is stored on ${cheapest.info.name.toLowerCase()}, public and permanent.`, 'the lowest price for a lasting copy.'],
      quote: cheapest,
      available: cheapest.info.phase === 0,
    });
  }
  if (bitcoin) {
    out.push({
      key: 'bitcoin',
      title: 'bitcoin storage',
      lines: ['your file is written into bitcoin itself.', 'the most durable network. costs more.'],
      quote: bitcoin,
      available: bitcoin.info.phase === 0,
    });
  }
  return out;
}
