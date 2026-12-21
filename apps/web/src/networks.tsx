import { useState } from 'react';
import type { JsonQuote, QuoteResponse, Tier } from './api';
import { costBar, gradeMeter } from './ascii';
import { formatAmount, formatUsd } from './format';

const TIERS: Tier[] = ['economy', 'normal', 'fast'];

/** The full, technical comparison of every network. Hidden by default. */
export function AllNetworks({
  quotes,
  tier,
  onTier,
}: {
  quotes: QuoteResponse;
  tier: Tier;
  onTier: (t: Tier) => void;
}) {
  const sources = Object.entries(quotes.sources);
  const estimated = sources.filter(([, s]) => s === 'fallback').map(([n]) => n);
  const maxTotal = Math.max(...quotes.quotes.filter((q) => q.fits).map((q) => q.totalUsd));

  return (
    <div className="networks">
      <div className="controls">
        <div className="tiers" role="radiogroup" aria-label="confirmation speed">
          <span className="dim">speed</span>
          {TIERS.map((t) => (
            <button key={t} role="radio" aria-checked={tier === t} className="radio" onClick={() => onTier(t)}>
              {tier === t ? '(*)' : '( )'} {t}
            </button>
          ))}
        </div>
        <span className="dim">
          live prices {sources.length - estimated.length}/{sources.length}
          {estimated.length > 0 && ` · estimated: ${estimated.join(', ')}`}
        </span>
      </div>

      <div className="table" role="table" aria-label="every network and its price">
        <div className="row row--head" role="row">
          <span role="columnheader">network</span>
          <span role="columnheader">lasts</span>
          <span role="columnheader">cost</span>
          <span role="columnheader" className="num">
            total
          </span>
          <span role="columnheader" className="num">
            status
          </span>
        </div>
        {quotes.quotes.map((q) => (
          <NetworkRow key={q.route} q={q} max={maxTotal} />
        ))}
      </div>
      <p className="dim small">speed applies to bitcoin and litecoin. grades: a = most durable, b = depends on fewer computers.</p>
    </div>
  );
}

function NetworkRow({ q, max }: { q: JsonQuote; max: number }) {
  const [open, setOpen] = useState(false);
  const status = q.info.phase === 0 ? 'live' : q.info.phase === 1 ? 'soon' : 'later';

  return (
    <div className={`route${q.fits ? '' : ' route--off'}`} role="rowgroup">
      <div className="row" role="row">
        <button className="route-name" role="cell" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
          <span className="dim">{open ? '-' : '+'}</span> {q.info.name.toLowerCase()}
        </button>
        <span role="cell" title={`permanence grade ${q.info.grade}`}>
          <span className="grade">{q.info.grade.padEnd(2, ' ')}</span> {gradeMeter(q.info.grade)}
        </span>
        <span role="cell" className="bar" aria-hidden>
          {q.fits ? costBar(q.totalUsd, max) : '··········'}
        </span>
        <span role="cell" className="num total">
          {q.fits ? formatUsd(q.totalUsd).toLowerCase() : 'too big'}
        </span>
        <span role="cell" className="num dim">
          {status}
        </span>
      </div>
      {open && (
        <div className="details">
          {q.fits ? (
            <>
              <p>
                <span className="dim">network fee </span>
                {formatAmount(q.network)} <span className="dim">≈ {formatUsd(q.networkUsd)}</span>
              </p>
              {q.serviceFeeUsd > 0 && (
                <p>
                  <span className="dim">perm fee </span>
                  {formatUsd(q.serviceFeeUsd)}
                </p>
              )}
              {q.postage && (
                <p>
                  <span className="dim">postage </span>
                  {formatAmount(q.postage)} <span className="dim">stays with your inscription</span>
                </p>
              )}
              <p>
                <span className="dim">math </span>
                {q.detail}
              </p>
            </>
          ) : (
            <p>{q.reason}</p>
          )}
          <p>
            <span className="dim">stores </span>
            {q.info.storesFile ? 'the whole file' : 'only the fingerprint'}
          </p>
          <p>
            <span className="dim">relies on </span>
            {q.info.dependsOn.toLowerCase()}
          </p>
        </div>
      )}
    </div>
  );
}
