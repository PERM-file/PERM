import { fingerprint, type Fingerprint } from '@inscribe/core';
import { useCallback, useEffect, useRef, useState } from 'react';
import { anchorFingerprint, getQuotes, type JsonQuote, type QuoteResponse, type Tier } from './api';
import { Rule, Spinner, costBar, gradeMeter } from './ascii';
import { BRAND, REPO_URL, TAGLINE } from './brand';
import { base64ToBytes, downloadBytes, formatAmount, formatBytes, formatUsd } from './format';
import { useTheme } from './theme';

type Status = { kind: 'idle' } | { kind: 'busy'; label: string } | { kind: 'error'; message: string };

const TIERS: Tier[] = ['economy', 'normal', 'fast'];

export function App() {
  const { theme, toggle } = useTheme();
  const [file, setFile] = useState<File | null>(null);
  const [fp, setFp] = useState<Fingerprint | null>(null);
  const [tier, setTier] = useState<Tier>('normal');
  const [quotes, setQuotes] = useState<QuoteResponse | null>(null);
  const [status, setStatus] = useState<Status>({ kind: 'idle' });
  const [anchoring, setAnchoring] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [copied, setCopied] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  const onFile = useCallback(async (f: File) => {
    setFile(f);
    setFp(null);
    setQuotes(null);
    setStatus({ kind: 'busy', label: 'fingerprinting on this device' });
    try {
      const bytes = new Uint8Array(await f.arrayBuffer());
      setFp(await fingerprint(bytes, { name: f.name, mimeType: f.type }));
      setStatus({ kind: 'idle' });
    } catch (err) {
      setStatus({ kind: 'error', message: `could not read the file: ${(err as Error).message}` });
    }
  }, []);

  useEffect(() => {
    if (!fp) return;
    let cancelled = false;
    setStatus({ kind: 'busy', label: 'pricing every route' });
    getQuotes({ sizeBytes: fp.sizeBytes, zeroBytes: fp.zeroBytes, mimeType: fp.mimeType, tier })
      .then((q) => {
        if (cancelled) return;
        setQuotes(q);
        setStatus({ kind: 'idle' });
      })
      .catch((err: Error) => !cancelled && setStatus({ kind: 'error', message: err.message }));
    return () => {
      cancelled = true;
    };
  }, [fp, tier]);

  const copyHash = async () => {
    if (!fp) return;
    await navigator.clipboard.writeText(fp.sha256);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };

  const getProof = async () => {
    if (!fp) return;
    setAnchoring(true);
    try {
      const r = await anchorFingerprint(fp.sha256);
      downloadBytes(base64ToBytes(r.ots), `${fp.name ?? fp.sha256}.ots`);
    } catch (err) {
      setStatus({ kind: 'error', message: `timestamp failed: ${(err as Error).message}` });
    } finally {
      setAnchoring(false);
    }
  };

  const sources = quotes ? Object.entries(quotes.sources) : [];
  const estimated = sources.filter(([, s]) => s === 'fallback').map(([n]) => n);
  const maxTotal = quotes ? Math.max(...quotes.quotes.filter((q) => q.fits).map((q) => q.totalUsd)) : 0;

  return (
    <div className="page">
      <header className="top">
        <a className="logo" href="/" aria-label={`${BRAND} home`}>
          <span className="logo-mark">[■]</span> {BRAND}
          <span className="cursor" aria-hidden>
            _
          </span>
        </a>
        <button className="btn" onClick={toggle} aria-label={`switch to ${theme === 'day' ? 'night' : 'day'} mode`}>
          {theme === 'day' ? 'night' : 'day'}
        </button>
      </header>
      <p className="tagline">
        <span className="dim">&gt;</span> {TAGLINE}. fingerprint · price · inscribe.
      </p>

      <Rule index="01" label="drop" />
      <section
        className={`drop${dragging ? ' drop--on' : ''}`}
        onClick={() => inputRef.current?.click()}
        onDragOver={(e) => {
          e.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragging(false);
          const f = e.dataTransfer.files[0];
          if (f) void onFile(f);
        }}
        role="button"
        tabIndex={0}
        aria-label="choose a file"
        onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && inputRef.current?.click()}
      >
        <input
          ref={inputRef}
          type="file"
          hidden
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) void onFile(f);
          }}
        />
        {file ? (
          <>
            <span className="drop-main">
              [*] {file.name} <span className="dim">{formatBytes(file.size)}</span>
            </span>
            <span className="dim">drop another file to replace it</span>
          </>
        ) : (
          <>
            <span className="drop-main">[+] drop a file here</span>
            <span className="dim">or click to choose. it is hashed on this device and never uploaded.</span>
          </>
        )}
      </section>

      {status.kind !== 'idle' && (
        <p className={`status${status.kind === 'error' ? ' status--err' : ''}`} role="status" aria-live="polite">
          {status.kind === 'busy' ? (
            <>
              <Spinner /> {status.label}
            </>
          ) : (
            <>! {status.message}</>
          )}
        </p>
      )}

      {fp && (
        <>
          <Rule index="02" label="fingerprint" />
          <dl className="kv">
            <dt>sha256</dt>
            <dd>
              <code className="hash">{fp.sha256}</code>{' '}
              <button className="btn btn--inline" onClick={copyHash}>
                {copied ? 'copied' : 'copy'}
              </button>
            </dd>
            <dt>size</dt>
            <dd>
              {formatBytes(fp.sizeBytes)} <span className="dim">({fp.sizeBytes.toLocaleString('en-US')} bytes)</span>
            </dd>
            <dt>type</dt>
            <dd>{fp.mimeType}</dd>
          </dl>
        </>
      )}

      {quotes && (
        <>
          <Rule index="03" label="routes" />
          <div className="controls">
            <div className="tiers" role="radiogroup" aria-label="confirmation speed">
              <span className="dim">speed</span>
              {TIERS.map((t) => (
                <button key={t} role="radio" aria-checked={tier === t} className="radio" onClick={() => setTier(t)}>
                  {tier === t ? '(*)' : '( )'} {t}
                </button>
              ))}
            </div>
            <span className="dim">
              locked until {new Date(quotes.lockedUntil).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
              {' · '}live {sources.length - estimated.length}/{sources.length}
            </span>
          </div>
          {estimated.length > 0 && (
            <p className="note">! estimated, no live data: {estimated.join(', ')}</p>
          )}

          <div className="table" role="table" aria-label="routes and prices">
            <div className="row row--head" role="row">
              <span role="columnheader">route</span>
              <span role="columnheader">permanence</span>
              <span role="columnheader">cost</span>
              <span role="columnheader" className="num">
                total
              </span>
              <span role="columnheader" />
            </div>
            {quotes.quotes.map((q) => (
              <RouteRow key={q.route} q={q} max={maxTotal} onProof={getProof} anchoring={anchoring} />
            ))}
          </div>
        </>
      )}

      <footer className="foot">
        <Rule />
        <p>anything inscribed publicly can never be deleted. not by you, not by us.</p>
        <p className="dim">
          phase 0 · prices every route · free timestamp proofs ·{' '}
          <a href={REPO_URL} target="_blank" rel="noreferrer">
            source
          </a>
        </p>
      </footer>
    </div>
  );
}

function RouteRow({
  q,
  max,
  onProof,
  anchoring,
}: {
  q: JsonQuote;
  max: number;
  onProof: () => void;
  anchoring: boolean;
}) {
  const [open, setOpen] = useState(false);
  const isAnchor = q.route === 'anchor';

  return (
    <div className={`route${q.fits ? '' : ' route--off'}${open ? ' route--open' : ''}`} role="rowgroup">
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
        <span role="cell" className="action">
          {isAnchor ? (
            <button className="btn btn--solid" onClick={onProof} disabled={anchoring}>
              {anchoring ? 'working' : 'get proof'}
            </button>
          ) : (
            <span className="dim">{q.info.phase === 1 ? 'phase 1' : 'phase 2'}</span>
          )}
        </span>
      </div>
      {open && (
        <div className="details">
          {q.fits ? (
            <>
              <p>
                <span className="dim">network </span>
                {formatAmount(q.network)} <span className="dim">≈ {formatUsd(q.networkUsd)}</span>
              </p>
              {q.serviceFeeUsd > 0 && (
                <p>
                  <span className="dim">service </span>
                  {formatUsd(q.serviceFeeUsd)}
                </p>
              )}
              {q.postage && (
                <p>
                  <span className="dim">postage </span>
                  {formatAmount(q.postage)} <span className="dim">stays in your inscription</span>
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
