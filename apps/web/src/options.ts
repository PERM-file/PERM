import type { AppConfig, JsonQuote } from './api';
import { X402_MAX_BYTES } from './x402';

export type OptionKey = 'proof' | 'store' | 'bitcoin' | 'litecoin';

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
 * Turn every network's quote into a few plain choices: a free proof, the
 * cheapest trusted permanent storage, and inscriptions on Bitcoin and Litecoin.
 */
export function keepOptions(quotes: JsonQuote[], config: AppConfig, sizeBytes: number): KeepOption[] {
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
  const litecoin = storing.find((q) => q.route === 'litecoin');

  // Arweave through Turbo: free for small files, paid in USDC from the
  // visitor's own wallet up to Turbo's single-request limit.
  const arweave = storing.find((q) => q.route === 'arweave');
  if (arweave && config.arweaveStorage && sizeBytes <= X402_MAX_BYTES) {
    out.push({
      key: 'store',
      title: 'permanent storage',
      lines: arweave.free
        ? ['your file is stored on arweave, public and permanent.', 'free for files up to 105 kb. no wallet needed.']
        : ['your file is stored on arweave, public and permanent.', 'you pay the network directly in usdc on base. no fees added.'],
      quote: arweave,
      available: true,
    });
  } else if (cheapest && cheapest.route !== 'bitcoin' && !(config.inscriptions && cheapest.route === 'litecoin')) {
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
      available: config.inscriptions,
    });
  }
  if (litecoin && config.inscriptions) {
    out.push({
      key: 'litecoin',
      title: 'litecoin storage',
      lines: ['your file is written into litecoin itself.', 'the same method as bitcoin, at a fraction of the cost.'],
      quote: litecoin,
      available: true,
    });
  }
  return out;
}
