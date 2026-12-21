import { fingerprint, type Fingerprint } from '@inscribe/core';
import { useCallback, useEffect, useRef, useState } from 'react';
import { anchorFingerprint, getQuotes, type JsonQuote, type QuoteResponse, type Tier } from './api';
import { base64ToBytes, downloadBytes, formatAmount, formatBytes, formatUsd } from './format';

type Status = { kind: 'idle' } | { kind: 'busy'; label: string } | { kind: 'error'; message: string };

const TIER_LABELS: Record<Tier, string> = { economy: 'Economy', normal: 'Normal', fast: 'Fast' };

export function App() {
  const [file, setFile] = useState<File | null>(null);
  const [fp, setFp] = useState<Fingerprint | null>(null);
  const [tier, setTier] = useState<Tier>('normal');
  const [quotes, setQuotes] = useState<QuoteResponse | null>(null);
  const [status, setStatus] = useState<Status>({ kind: 'idle' });
  const [anchoring, setAnchoring] = useState(false);
  const [dragging, setDragging] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  const onFile = useCallback(async (f: File) => {
    setFile(f);
    setFp(null);
    setQuotes(null);
    setStatus({ kind: 'busy', label: 'Fingerprinting in your browser…' });
    try {
      const bytes = new Uint8Array(await f.arrayBuffer());
      setFp(await fingerprint(bytes, { name: f.name, mimeType: f.type }));
      setStatus({ kind: 'idle' });
    } catch (err) {
      setStatus({ kind: 'error', message: `Could not read the file: ${(err as Error).message}` });
    }
  }, []);

  useEffect(() => {
    if (!fp) return;
    let cancelled = false;
    setStatus({ kind: 'busy', label: 'Pricing every route…' });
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

  const getProof = async () => {
    if (!fp) return;
    setAnchoring(true);
    try {
      const r = await anchorFingerprint(fp.sha256);
      downloadBytes(base64ToBytes(r.ots), `${fp.name ?? fp.sha256}.ots`);
    } catch (err) {
      setStatus({ kind: 'error', message: `Timestamp failed: ${(err as Error).message}` });
    } finally {
      setAnchoring(false);
    }
  };

  const fallbackSources = quotes
    ? Object.entries(quotes.sources).filter(([, s]) => s === 'fallback').map(([n]) => n)
    : [];

  return (
    <main>
      <header>
        <h1>Inscribe</h1>
        <p className="lead">Make any file permanent and public. Compare every chain, see the real price, keep the proof.</p>
      </header>

      <section
        className={`drop ${dragging ? 'drop--active' : ''}`}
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
        <strong>{file ? file.name : 'Drop a file here'}</strong>
        <span>{file ? 'Drop another file to replace it' : 'or click to choose one. It is hashed on your device and never uploaded.'}</span>
      </section>

      {status.kind === 'busy' && <p className="status">{status.label}</p>}
      {status.kind === 'error' && <p className="status status--error">{status.message}</p>}

      {fp && (
        <section className="card">
          <h2>Fingerprint</h2>
          <dl className="facts">
            <dt>SHA-256</dt>
            <dd>
              <code>{fp.sha256}</code>
              <button className="link" onClick={() => navigator.clipboard.writeText(fp.sha256)}>
                Copy
              </button>
            </dd>
            <dt>Size</dt>
            <dd>{formatBytes(fp.sizeBytes)} ({fp.sizeBytes.toLocaleString('en-US')} bytes)</dd>
            <dt>Type</dt>
            <dd>{fp.mimeType}</dd>
          </dl>
        </section>
      )}

      {quotes && (
        <section>
          <div className="routes-head">
            <h2>Routes</h2>
            <div className="tiers" role="radiogroup" aria-label="Confirmation speed">
              {(Object.keys(TIER_LABELS) as Tier[]).map((t) => (
                <button key={t} role="radio" aria-checked={tier === t} className={tier === t ? 'on' : ''} onClick={() => setTier(t)}>
                  {TIER_LABELS[t]}
                </button>
              ))}
            </div>
          </div>
          <p className="muted">
            Prices locked until {new Date(quotes.lockedUntil).toLocaleTimeString()}. Speed tiers apply to Bitcoin and Litecoin.
          </p>
          {fallbackSources.length > 0 && (
            <p className="status status--warn">
              Live data unavailable for {fallbackSources.join(', ')}: those prices are rough estimates.
            </p>
          )}
          <div className="routes">
            {quotes.quotes.map((q) => (
              <RouteCard key={q.route} q={q} onProof={getProof} anchoring={anchoring} />
            ))}
          </div>
        </section>
      )}

      <footer>
        Anything inscribed publicly can never be deleted, by you or by us. Inscribing opens in phase 1; this build
        prices every route and issues free timestamp proofs.
      </footer>
    </main>
  );
}

function RouteCard({ q, onProof, anchoring }: { q: JsonQuote; onProof: () => void; anchoring: boolean }) {
  const isAnchor = q.route === 'anchor';
  return (
    <article className={`route ${q.fits ? '' : 'route--off'}`}>
      <div className="route-top">
        <h3>{q.info.name}</h3>
        <span className={`grade grade--${q.info.grade.replace('+', 'p').replace('-', 'm')}`} title="Permanence grade">
          {q.info.grade}
        </span>
      </div>
      <p className="price">{q.fits ? formatUsd(q.totalUsd) : 'Does not fit'}</p>
      {q.fits ? (
        <ul className="breakdown">
          <li>
            Network: {formatAmount(q.network)} ({formatUsd(q.networkUsd)})
          </li>
          {q.serviceFeeUsd > 0 && <li>Inscribe fee: {formatUsd(q.serviceFeeUsd)}</li>}
          {q.postage && (
            <li>
              Postage kept in your inscription: {formatAmount(q.postage)} ({formatUsd(q.postageUsd)})
            </li>
          )}
          <li className="muted">{q.detail}</li>
        </ul>
      ) : (
        <p className="muted">{q.reason}</p>
      )}
      <p className="depends">
        {q.info.storesFile ? 'Stores the whole file.' : 'Stores only the fingerprint.'} Depends on: {q.info.dependsOn}
      </p>
      {isAnchor ? (
        <button className="primary" onClick={onProof} disabled={anchoring}>
          {anchoring ? 'Requesting proof…' : 'Get free proof (.ots)'}
        </button>
      ) : (
        <button disabled>{q.info.phase === 1 ? 'Inscribing opens in phase 1' : 'Coming in phase 2'}</button>
      )}
    </article>
  );
}
