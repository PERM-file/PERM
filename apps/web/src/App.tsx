import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { anchorFingerprint, getConfig, getQuotes, type AppConfig, type QuoteResponse, type Tier } from './api';
import { Rule, Spinner, gradeMeter } from './ascii';
import { BRAND, DOCS_URL, HEROES, LOGO, REPO_URL, X_URL } from './brand';
import { Faq } from './faq';
import { base64ToBytes, downloadBytes, formatBytes, formatUsd } from './format';
import { hashFile, type FileFacts } from './hash';
import { AllNetworks } from './networks';
import { keepOptions, type KeepOption } from './options';
import { isFree, permalink, prepareItem, receiptJson, uploadItem, verifyStored, type StoredFile } from './store';
import type { DataItem } from './ans104';
import { connect, declined, findWallets, signTypedData, usdcBalance, useBase, type Wallet } from './wallet';
import { formatUsdc, newAuthorization, paymentHeader, priceStorage, typedData, type PaymentRequirements } from './x402';
import { pictureAddress, shortAddress, shownAccount, watchAccount, type Shown } from '@perm/inscribe/account';
import { firstVisit, onGuideButton, type GuideTopic } from '@perm/inscribe/guide-seen';
import { Picture } from './picture';
import { MOON, SUN } from './daynight';
import { rememberFile } from './files';
import { useTheme } from './theme';
import { Progress } from './progress-view';
import type { Inscribed } from './inscribe';
import { loadJobs, parseBackup, saveJob, type Job } from './jobs';
import { hold, type Finding } from './findings';

// Inscriptions load once someone chooses one: the wallet and transaction code is large.
const InscribeFlow = lazy(() => import('./inscribe').then((m) => ({ default: m.InscribeFlow })));
const ResumeJob = lazy(() => import('./inscribe').then((m) => ({ default: m.ResumeJob })));
const InscribedDone = lazy(() => import('./inscribe').then((m) => ({ default: m.InscribedDone })));
const View = lazy(() => import('./view').then((m) => ({ default: m.View })));
const PocketPage = lazy(() => import('./pocket').then((m) => ({ default: m.PocketPage })));
const Dashboard = lazy(() => import('./dashboard').then((m) => ({ default: m.Dashboard })));
const Verify = lazy(() => import('./verify').then((m) => ({ default: m.Verify })));

type Tool = 'upload' | 'view' | 'verify' | 'pocket' | 'wallet';
type Route = { tool: Tool; id: string | null };

/** The page's address as a tool: / uploads, /view and /i/<id> view, /verify checks a file. */
function routeOf(path: string): Route {
  if (path === '/view' || path === '/view/') return { tool: 'view', id: null };
  if (path.startsWith('/i/')) {
    let id: string | null = null;
    try {
      id = decodeURIComponent(path.slice(3)) || null;
    } catch {
      // A malformed address: show the empty viewer.
    }
    return { tool: 'view', id };
  }
  if (path === '/verify' || path === '/verify/') return { tool: 'verify', id: null };
  if (path === '/pocket' || path === '/pocket/') return { tool: 'pocket', id: null };
  if (path === '/wallet' || path === '/wallet/') return { tool: 'wallet', id: null };
  return { tool: 'upload', id: null };
}

const TOOLS: { tool: Tool; path: string; label: string }[] = [
  { tool: 'upload', path: '/', label: 'upload' },
  { tool: 'view', path: '/view', label: 'view' },
  { tool: 'verify', path: '/verify', label: 'verify' },
  { tool: 'pocket', path: '/pocket', label: 'pocket' },
];

const Loading = () => (
  <p className="status">
    <Spinner /> loading
  </p>
);

type Step = 'upload' | 'choose' | 'done';
type Proof = { bytes: Uint8Array; filename: string };
type Result =
  | { kind: 'proof'; proof: Proof }
  | { kind: 'stored'; stored: StoredFile }
  | { kind: 'inscribed'; inscribed: Inscribed };

export function App() {
  const { theme, toggle } = useTheme();
  const other = theme === 'day' ? 'night mode' : 'day mode';
  const [route, setRoute] = useState<Route>(() => routeOf(location.pathname));
  const [file, setFile] = useState<File | null>(null);
  const [facts, setFacts] = useState<FileFacts | null>(null);
  const [reading, setReading] = useState<number | null>(null);
  const [tier, setTier] = useState<Tier>('normal');
  const [quotes, setQuotes] = useState<QuoteResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [working, setWorking] = useState(false);
  const [result, setResult] = useState<Result | null>(null);
  const [storing, setStoring] = useState(false);
  const [config, setConfig] = useState<AppConfig>({ arweaveStorage: false, arweaveFreeBytes: 0, inscriptions: false, pocket: false });
  const [configured, setConfigured] = useState(false);
  const [pending, setPending] = useState<Job[]>(() => loadJobs());
  const [resume, setResume] = useState<Job | null>(null);
  const [showAll, setShowAll] = useState(false);
  const [findings, setFindings] = useState<Finding[] | null>(null);
  const [safetyOk, setSafetyOk] = useState(false);
  const [cleaned, setCleaned] = useState(false);

  const [account, setAccount] = useState(shownAccount);
  useEffect(() => watchAccount(() => setAccount(shownAccount())), []);

  const step: Step = result ? 'done' : file || resume ? 'choose' : 'upload';

  useEffect(() => {
    getConfig().then((c) => {
      setConfig(c);
      setConfigured(true);
    });
  }, []);

  useEffect(() => {
    const onPop = () => setRoute(routeOf(location.pathname));
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  const go = useCallback((path: string) => {
    if (path !== location.pathname) history.pushState(null, '', path);
    setRoute(routeOf(path));
    window.scrollTo({ top: 0 });
  }, []);

  const reset = () => {
    setFile(null);
    setResume(null);
    setPending(loadJobs());
    setFacts(null);
    setQuotes(null);
    setResult(null);
    setStoring(false);
    setError(null);
    setShowAll(false);
    setFindings(null);
    setSafetyOk(false);
    setCleaned(false);
    window.scrollTo({ top: 0 });
  };

  const onFile = async (f: File, isCleanCopy = false) => {
    reset();
    setFile(f);
    setCleaned(isCleanCopy);
    setReading(0);
    try {
      const fileFacts = await hashFile(f, setReading);
      setReading(null);
      setFacts(fileFacts);
      const { checkFile } = await import('./preflight');
      setFindings(await checkFile(f, fileFacts.mimeType));
    } catch (err) {
      setError(`could not read this file: ${(err as Error).message}`);
    } finally {
      setReading(null);
    }
  };

  const removeHiddenData = async () => {
    if (!file) return;
    const { withoutMetadata } = await import('./preflight');
    const clean = await withoutMetadata(file);
    if (clean) await onFile(clean, true);
  };

  useEffect(() => {
    if (!facts) return;
    let cancelled = false;
    setQuotes(null);
    getQuotes({ sizeBytes: facts.sizeBytes, zeroBytes: facts.zeroBytes, mimeType: facts.mimeType, tier })
      .then((q) => !cancelled && setQuotes(q))
      .catch((err: Error) => !cancelled && setError(`could not load prices: ${err.message}`));
    return () => {
      cancelled = true;
    };
  }, [facts, tier]);

  const getProof = async () => {
    if (!facts) return;
    setWorking(true);
    setError(null);
    try {
      const r = await anchorFingerprint(facts.sha256);
      const p = { bytes: base64ToBytes(r.ots), filename: `${facts.name}.ots` };
      downloadBytes(p.bytes, p.filename);
      setResult({ kind: 'proof', proof: p });
      window.scrollTo({ top: 0 });
    } catch (err) {
      setError(`the proof could not be created: ${(err as Error).message}. please try again.`);
    } finally {
      setWorking(false);
    }
  };

  const onStored = useCallback((stored: StoredFile) => {
    rememberFile({ id: stored.id, network: 'arweave', name: stored.name, contentType: stored.mimeType, size: stored.sizeBytes, sha256: stored.sha256, at: stored.storedAt });
    setResult({ kind: 'stored', stored });
    window.scrollTo({ top: 0 });
  }, []);

  const onInscribed = useCallback((inscribed: Inscribed) => {
    const { chain, name, contentType, size, sha256, destination, revealTxid } = inscribed;
    rememberFile({ id: `${revealTxid}i0`, network: chain, name, contentType, size, sha256, at: new Date().toISOString(), to: destination });
    setResult({ kind: 'inscribed', inscribed });
    setResume(null);
    setPending(loadJobs());
    window.scrollTo({ top: 0 });
  }, []);

  const onBusy = useCallback((busy: boolean) => {
    setWorking(busy);
    setStoring(busy);
    if (busy) setError(null);
  }, []);

  const openBackup = async (f: File) => {
    try {
      const job = parseBackup(await f.text());
      saveJob(job);
      reset();
      setResume(job);
    } catch (err) {
      setError((err as Error).message);
    }
  };

  const openJob = (job: Job) => {
    reset();
    setResume(job);
    go('/');
  };

  // The guide opens from its button, from questions next to paying, and by itself on the first visit.
  const openGuide = async (about?: GuideTopic) => {
    const guide = await import('@perm/inscribe/guide');
    guide.openGuide({
      site: 'perm',
      pocket: config.pocket,
      swap: !!config.swap,
      payments: config.inscriptions,
      about,
      ...(step === 'upload' ? { onStart: startUpload } : {}),
    });
  };
  const startUpload = () => {
    go('/');
    // The upload box may only be there after the next render.
    setTimeout(() => document.querySelector<HTMLInputElement>('.drop input[type=file]')?.click(), 50);
  };
  const guideRef = useRef(openGuide);
  guideRef.current = openGuide;
  useEffect(() => onGuideButton((about) => void guideRef.current(about)), []);
  useEffect(() => {
    // Not over a shared file, a linked section or an unfinished payment.
    if (configured && location.pathname === '/' && !location.hash && !file && !loadJobs().length && firstVisit()) void guideRef.current();
    // Only when the page was just opened.
  }, [configured]);

  // Each tool opens with the same hero, until there is something of its own to show.
  const hero = HEROES[route.tool];
  const showHero = route.tool === 'upload' ? step === 'upload' : route.tool === 'view' ? !route.id : route.tool === 'wallet' ? !account : true;

  return (
    <div className="page">
      <header className="top">
        <button
          className="logo"
          onClick={() => {
            reset();
            go('/');
          }}
          aria-label={`${BRAND}, start over`}
        >
          <img className="logo-mark ink" src="/mark.png" alt="" width={14} height={24} />
          <span>
            {BRAND}
            <span className="cursor" aria-hidden>
              _
            </span>
          </span>
        </button>
        <nav className="nav">
          <a href="#faq">faq</a>
          <a href={DOCS_URL} target="_blank" rel="noreferrer">
            docs
          </a>
        </nav>
        <WalletButton account={account} here={route.tool === 'wallet'} pocket={config.pocket} go={go} />
      </header>
      <button className="daynight" onClick={toggle} aria-label={other} title={other}>
        <svg viewBox="0 0 11 11" aria-hidden>
          <path d={theme === 'day' ? MOON : SUN} />
        </svg>
      </button>

      {showHero && (
        <section className="hero">
          <img
            className="hero-logo ink"
            src="/logo.png"
            alt="the PERM logo: a circle of people holding hands under a star"
            width={477}
            height={480}
          />
          <div className="hero-text">
            <pre className="ascii-logo" aria-hidden>
              {LOGO}
            </pre>
            <h1>{hero.title}</h1>
            <p className="lead">
              {hero.lead[0]}
              <br />
              {hero.lead[1]}
            </p>
          </div>
        </section>
      )}

      <nav className="tools" aria-label="tools">
        {TOOLS.filter((t) => t.tool !== 'pocket' || config.pocket || route.tool === 'pocket').map((t) => (
          <a
            key={t.tool}
            href={t.path}
            className={t.tool === route.tool ? 'tools-item tools-item--on' : 'tools-item'}
            aria-current={t.tool === route.tool ? 'page' : undefined}
            onClick={(e) => {
              e.preventDefault();
              go(t.path);
            }}
          >
            {t.label}
          </a>
        ))}
        <button className="btn guide-button" data-guide="">
          ? how it works
        </button>
      </nav>

      {route.tool !== 'upload' && (
        <Suspense fallback={<Loading />}>
          {route.tool === 'view' ? <View id={route.id} go={go} /> : route.tool === 'pocket' ? <PocketPage open={config.pocket} swap={config.swap} /> : route.tool === 'wallet' ? <Dashboard pocket={config.pocket} swap={config.swap} pending={pending} onResume={openJob} go={go} /> : <Verify go={go} />}
        </Suspense>
      )}

      {route.tool === 'upload' && <Steps step={step} />}

      {route.tool === 'upload' && (
        <>
        {step === 'upload' &&
          pending.map((job) => (
            <p key={job.address} className="notice">
              ! you have an unfinished {job.chain} inscription for <strong>{job.name}</strong>.{' '}
              <button className="btn btn--inline" onClick={() => setResume(job)}>
                finish it
              </button>
            </p>
          ))}

        {step === 'upload' && <DropZone onFile={onFile} />}

        {resume && !result && (
          <>
            <Suspense fallback={<Loading />}>
              <ResumeJob job={resume} pocket={config.pocket} swap={config.swap} onBusy={onBusy} onDone={onInscribed} onError={setError} onClose={reset} />
            </Suspense>
            {error && <p className="status status--err">! {error}</p>}
          </>
        )}

        {step === 'choose' && file && !resume && (
          <>
            <FileCard file={file} facts={facts} reading={reading} onReplace={onFile} />
            {facts && (
              <Safety
                findings={findings}
                confirmed={safetyOk}
                onConfirm={setSafetyOk}
                cleaned={cleaned}
                onClean={removeHiddenData}
                working={working}
              />
            )}

            {facts && (
              <section aria-labelledby="choose-title">
                <h2 id="choose-title" className="h2">
                  how do you want to keep it?
                </h2>
                {!quotes && !error && (
                  <p className="status">
                    <Spinner /> checking today's prices
                  </p>
                )}
                {quotes && (
                  <>
                    <div className="options">
                      {keepOptions(quotes.quotes, config, facts.sizeBytes).map((o) => (
                        <OptionCard
                          key={o.key}
                          o={o}
                          pocket={config.pocket}
                          swap={config.swap}
                          file={file}
                          facts={facts}
                          onProof={getProof}
                          onBusy={onBusy}
                          onStored={onStored}
                          onInscribed={onInscribed}
                          onError={setError}
                          working={working}
                          storing={storing}
                          held={hold(findings, safetyOk)}
                        />
                      ))}
                    </div>
                    <p className="note">
                      prices are held until{' '}
                      {new Date(quotes.lockedUntil).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}. you
                      pay once, no subscription.
                    </p>
                    <button className="link" onClick={() => setShowAll((s) => !s)} aria-expanded={showAll}>
                      {showAll ? '- hide' : '+ compare'} all {quotes.quotes.length} networks (advanced)
                    </button>
                    {showAll && <AllNetworks quotes={quotes} tier={tier} onTier={setTier} />}
                  </>
                )}
              </section>
            )}
            {error && <p className="status status--err">! {error}</p>}
          </>
        )}

        {result?.kind === 'proof' && facts && <Done proof={result.proof} facts={facts} onAgain={reset} />}
        {result?.kind === 'stored' && <Stored stored={result.stored} onAgain={reset} />}
        {result?.kind === 'inscribed' && (
          <Suspense fallback={<Loading />}>
            <InscribedDone r={result.inscribed} onAgain={reset} />
          </Suspense>
        )}

        {step === 'upload' && (
          <>
            <Rule index="?" label="how it works" />
            <ol className="how" id="how">
              <li>
                <span className="how-n">01</span>
                <span>
                  <strong>drop a file.</strong> <span className="dim">any type, any size. your browser reads it right here.</span>
                </span>
              </li>
              <li>
                <span className="how-n">02</span>
                <span>
                  <strong>choose how to keep it.</strong>{' '}
                  <span className="dim">a free proof, or permanent storage with the price shown up front.</span>
                </span>
              </li>
              <li>
                <span className="how-n">03</span>
                <span>
                  <strong>done, forever.</strong>{' '}
                  <span className="dim">keep your proof file, or share your permanent link.</span>
                </span>
              </li>
            </ol>
          </>
        )}
        </>
      )}

      <Rule index="?" label="questions" />
      <div id="faq">
        <Faq />
      </div>

      <footer className="foot">
        <Rule />
        <p>stored files are public and can never be deleted. not by you, not by us.</p>
        <BackupPicker onFile={openBackup} />
        <p className="dim">
          {BRAND} · open source ·{' '}
          <a href={DOCS_URL} target="_blank" rel="noreferrer">
            docs
          </a>{' '}
          ·{' '}
          <a href={REPO_URL} target="_blank" rel="noreferrer">
            github
          </a>{' '}
          ·{' '}
          <a href={X_URL} target="_blank" rel="noreferrer">
            x
          </a>
        </p>
      </footer>
    </div>
  );
}

/** Top right on every page: connect a wallet, or open its dashboard. */
function WalletButton({ account, here, pocket, go }: { account: Shown | null; here: boolean; pocket: boolean; go: (path: string) => void }) {
  if (!account) {
    return (
      <button className="btn btn--solid wallet-button" onClick={() => void import('@perm/inscribe').then((m) => m.openConnect({ pocket }))}>
        connect<span className="wallet-more"> wallet</span>
      </button>
    );
  }
  const picture = pictureAddress();
  return (
    <a
      className="btn wallet-button"
      aria-label={`my dashboard, ${account.kind === 'pocket' ? 'my pocket' : shortAddress(account.address)}`}
      href="/wallet"
      title="open my dashboard"
      aria-current={here ? 'page' : undefined}
      onClick={(e) => {
        if (e.metaKey || e.ctrlKey || e.shiftKey) return;
        e.preventDefault();
        go('/wallet');
      }}
    >
      {picture && <Picture address={picture} small />}
      <span className={picture ? 'wallet-label' : undefined}>{account.kind === 'pocket' ? 'my pocket' : shortAddress(account.address)}</span>
    </a>
  );
}

const FINDING_LABEL = { block: 'not allowed', warn: 'check', info: 'note' } as const;

/**
 * The safety check's result, shown before any way to store the file. Blocks
 * leave only the free proof; warnings need one confirmation; notes need none.
 */
function Safety({
  findings,
  confirmed,
  onConfirm,
  cleaned,
  onClean,
  working,
}: {
  findings: Finding[] | null;
  confirmed: boolean;
  onConfirm: (ok: boolean) => void;
  cleaned: boolean;
  onClean: () => void;
  working: boolean;
}) {
  const [cleaning, setCleaning] = useState(false);
  if (!findings) {
    return (
      <p className="status" role="status">
        <Spinner /> checking the file for anything that should not be public…
      </p>
    );
  }
  const blocked = findings.some((f) => f.level === 'block');
  const warned = findings.some((f) => f.level === 'warn');
  const canClean = findings.some((f) => f.fix === 'strip-metadata');
  return (
    <section className="safety" aria-label="safety check">
      {findings.length === 0 && (
        <p>
          [x] safety check: nothing risky found.
          {cleaned && <span className="dim"> hidden photo data removed: this clean copy is the one stored.</span>}
        </p>
      )}
      {findings.length > 0 && (
        <>
          <p>safety check</p>
          <ul className="findings">
            {findings.map((f) => (
              <li key={f.id} className={`finding finding--${f.level}`}>
                <strong className="finding-label">{FINDING_LABEL[f.level]}</strong>
                <span>{f.text}</span>
              </li>
            ))}
          </ul>
        </>
      )}
      {canClean && (
        <button
          className="btn"
          disabled={working || cleaning}
          onClick={async () => {
            setCleaning(true);
            try {
              await onClean();
            } finally {
              setCleaning(false);
            }
          }}
        >
          {cleaning ? 'removing…' : 'remove hidden data'}
        </button>
      )}
      {blocked ? (
        <p className="dim small">
          storing this file is not offered. the free proof still works: it publishes only the fingerprint, never the file.
        </p>
      ) : (
        warned && (
          <label className="check">
            <input type="checkbox" checked={confirmed} onChange={(e) => onConfirm(e.target.checked)} />
            <span>i have checked each point above, and all of it may be public forever.</span>
          </label>
        )
      )}
    </section>
  );
}

/** Finish an inscription from a backup file saved during payment. */
function BackupPicker({ onFile }: { onFile: (f: File) => void }) {
  const inputRef = useRef<HTMLInputElement>(null);
  return (
    <p className="dim small">
      <button className="link" onClick={() => inputRef.current?.click()}>
        finish an inscription from a backup file
      </button>
      <input
        ref={inputRef}
        type="file"
        accept="application/json,.json"
        hidden
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) onFile(f);
          e.target.value = '';
        }}
      />
    </p>
  );
}

function Steps({ step }: { step: Step }) {
  const steps: [Step, string][] = [
    ['upload', 'upload'],
    ['choose', 'choose'],
    ['done', 'done'],
  ];
  const at = steps.findIndex(([s]) => s === step);
  return (
    <ol className="steps" aria-label="progress">
      {steps.map(([s, label], i) => (
        <li key={s} className={i === at ? 'on' : i < at ? 'past' : ''} aria-current={i === at ? 'step' : undefined}>
          {i > 0 && <span className="steps-line" aria-hidden>--</span>}
          <span className="steps-item">
            [{i < at ? 'x' : i + 1}] {label}
          </span>
        </li>
      ))}
    </ol>
  );
}

function DropZone({ onFile }: { onFile: (f: File) => void }) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);
  return (
    <section
      className={`drop${over ? ' drop--on' : ''}`}
      onClick={() => inputRef.current?.click()}
      onDragOver={(e) => {
        e.preventDefault();
        setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => {
        e.preventDefault();
        setOver(false);
        const f = e.dataTransfer.files[0];
        if (f) onFile(f);
      }}
      role="button"
      tabIndex={0}
      aria-label="choose a file to upload"
      onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && inputRef.current?.click()}
    >
      <input
        ref={inputRef}
        type="file"
        hidden
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) onFile(f);
          e.target.value = '';
        }}
      />
      <img className="drop-mark ink" src="/mark.png" alt="" width={28} height={48} />
      <span className="drop-main">drop your file here</span>
      <span className="btn btn--solid">choose a file</span>
      <span className="dim small">photos, videos, documents, music: anything works</span>
    </section>
  );
}

/** Raster formats every current browser can decode into a bitmap. */
const PREVIEWABLE = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp', 'image/avif', 'image/bmp']);

function FileCard({
  file,
  facts,
  reading,
  onReplace,
}: {
  file: File;
  facts: FileFacts | null;
  reading: number | null;
  onReplace: (f: File) => void;
}) {
  const [hasPreview, setHasPreview] = useState(false);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  // Decode a small thumbnail straight onto a canvas: the file's bytes never
  // become a URL or markup, and large photos are never shown at full size.
  useEffect(() => {
    setHasPreview(false);
    if (!PREVIEWABLE.has(file.type) || file.size > 25_000_000) return;
    let cancelled = false;
    createImageBitmap(file, { resizeWidth: 192, resizeQuality: 'medium' })
      .then((bmp) => {
        const c = canvasRef.current;
        if (!cancelled && c) {
          c.width = bmp.width;
          c.height = bmp.height;
          c.getContext('2d')?.drawImage(bmp, 0, 0);
          setHasPreview(true);
        }
        bmp.close();
      })
      .catch(() => {
        // Unsupported or damaged image: keep showing the file extension.
      });
    return () => {
      cancelled = true;
    };
  }, [file]);

  const ext = (file.name.split('.').pop() ?? 'file').slice(0, 5).toUpperCase();

  return (
    <section className="file" aria-label="your file">
      <div className="file-thumb">
        <canvas ref={canvasRef} hidden={!hasPreview} aria-hidden />
        {!hasPreview && <span className="file-ext">.{ext.toLowerCase()}</span>}
      </div>
      <div className="file-info">
        <p className="file-name">{file.name}</p>
        <p className="dim">{formatBytes(file.size)}</p>
        {facts && (
          <p className="dim small fingerprint" title="the file's fingerprint: a unique code for these exact bytes">
            fingerprint {facts.sha256.slice(0, 12)}…{facts.sha256.slice(-6)}
          </p>
        )}
        <button className="link small" onClick={() => inputRef.current?.click()}>
          choose a different file
        </button>
        <input
          ref={inputRef}
          type="file"
          hidden
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) onReplace(f);
            e.target.value = '';
          }}
        />
      </div>
      {reading !== null && <Progress label="reading on your device" done={Math.round(reading * file.size)} total={file.size} />}
    </section>
  );
}

function OptionCard({
  o,
  pocket,
  swap,
  file,
  facts,
  onProof,
  onBusy,
  onStored,
  onInscribed,
  onError,
  working,
  storing,
  held,
}: {
  o: KeepOption;
  pocket: boolean;
  swap?: boolean;
  file: File;
  facts: FileFacts;
  onProof: () => void;
  onBusy: (busy: boolean) => void;
  onStored: (s: StoredFile) => void;
  onInscribed: (r: Inscribed) => void;
  onError: (msg: string) => void;
  working: boolean;
  storing: boolean;
  /** Why storing waits, from the safety check. The free proof never waits. */
  held: string | null;
}) {
  const free = o.quote.totalUsd === 0;
  return (
    <article className={`option${o.key === 'proof' ? ' option--main' : ''}`}>
      <div className="option-head">
        <h3>{o.title}</h3>
        <span className="option-price">{free ? 'free' : approxUsd(o.quote.totalUsd)}</span>
      </div>
      {o.lines.map((l) => (
        <p key={l}>{l}</p>
      ))}
      <p className="dim small">
        lasts {gradeMeter(o.quote.info.grade)} {o.quote.info.storesFile ? 'public, can never be deleted' : 'only the fingerprint is published'}
      </p>
      {!o.available ? (
        <p className="option-soon">
          <span className="btn option-cta" aria-disabled>
            opening soon
          </span>
        </p>
      ) : o.key !== 'proof' && held ? (
        <p className="option-held">{held}</p>
      ) : o.key === 'proof' ? (
        <button className="btn btn--solid option-cta" onClick={onProof} disabled={working}>
          {working && !storing ? 'sealing your proof…' : 'get free proof'}
        </button>
      ) : o.key === 'bitcoin' || o.key === 'litecoin' ? (
        <Suspense fallback={<Loading />}>
          <InscribeFlow
            chain={o.key}
            pocketOn={pocket && o.key === 'litecoin'}
            swap={swap}
            file={file}
            facts={facts}
            quote={o.quote}
            working={working}
            onBusy={onBusy}
            onDone={onInscribed}
            onError={onError}
          />
        </Suspense>
      ) : (
        <StoreFlow file={file} facts={facts} working={working} onBusy={onBusy} onStored={onStored} onError={onError} />
      )}
    </article>
  );
}

/** "≈ $0.04", or "< $0.01" as it stands: an estimate until the exact price is fetched. */
const approxUsd = (usd: number) => {
  const s = formatUsd(usd);
  return s.startsWith('<') ? s : `≈ ${s}`;
};

type Ready = { item: DataItem; price: PaymentRequirements | null };

/**
 * Storing is final, so nothing leaves the device until the visitor has seen
 * the exact price and confirmed both facts. Small files are free; larger ones
 * are paid from the visitor's own wallet, straight to the storage network.
 */
function StoreFlow({
  file,
  facts,
  working,
  onBusy,
  onStored,
  onError,
}: {
  file: File;
  facts: FileFacts;
  working: boolean;
  onBusy: (busy: boolean) => void;
  onStored: (s: StoredFile) => void;
  onError: (msg: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [ready, setReady] = useState<Ready | null>(null);
  const [publicOk, setPublicOk] = useState(false);
  const [rightsOk, setRightsOk] = useState(false);
  const [wallets, setWallets] = useState<Wallet[] | null>(null);
  const [step, setStep] = useState<string | null>(null);
  const [sent, setSent] = useState<{ done: number; total: number } | null>(null);
  const onSent = (done: number, total: number) => setSent({ done, total });

  // Sign the item and fetch its exact price as soon as the visitor opens the step.
  useEffect(() => {
    if (!open || ready) return;
    let cancelled = false;
    (async () => {
      const item = await prepareItem(file, facts);
      const price = isFree(item) ? null : await priceStorage(item.bytes.length);
      if (!cancelled) setReady({ item, price });
    })().catch((err) => {
      if (!cancelled) {
        setOpen(false);
        onError(storeError(err));
      }
    });
    return () => {
      cancelled = true;
    };
  }, [open, ready, file, facts, onError]);

  const run = async (work: () => Promise<StoredFile>) => {
    onBusy(true);
    try {
      onStored(await work());
    } catch (err) {
      onError(storeError(err));
    } finally {
      setStep(null);
      setSent(null);
      setWallets(null);
      onBusy(false);
    }
  };

  const storeFree = () =>
    run(async () => {
      setStep('storing your file forever…');
      return uploadItem(ready!.item, facts, undefined, onSent);
    });

  const payWith = (w: Wallet) =>
    run(async () => {
      const { item, price } = ready!;
      if (!price) throw new Error('no price');
      setStep(`connecting to ${w.name}…`);
      const from = await connect(w);
      setStep('switching your wallet to base…');
      await useBase(w);
      setStep('checking your usdc on base…');
      const balance = await usdcBalance(w, from);
      if (balance < BigInt(price.maxAmountRequired)) {
        throw new Error(
          `low balance: your wallet has ${formatUsdc(balance.toString())} usdc on base, and this needs ${formatUsdc(price.maxAmountRequired)}.`,
        );
      }
      setStep('approve the payment in your wallet…');
      const auth = newAuthorization(from, price);
      const signature = await signTypedData(w, from, typedData(auth, price));
      setStep('storing your file forever…');
      return uploadItem(item, facts, { header: paymentHeader(auth, signature), amount: price.maxAmountRequired }, onSent);
    });

  const startPayment = async () => {
    const found = await findWallets();
    if (found.length === 0) {
      onError(
        'no wallet found in this browser. install one such as metamask, rabby or coinbase wallet, or open this page in your wallet app.',
      );
    } else if (found.length === 1) {
      payWith(found[0]!);
    } else {
      setWallets(found);
    }
  };

  if (step && sent) {
    return (
      <Progress label={step} done={sent.done} total={sent.total} finished="every byte is out. waiting for the network to confirm…" />
    );
  }
  if (step) {
    return (
      <p className="status" role="status">
        <Spinner /> {step}
      </p>
    );
  }
  if (!open) {
    return (
      <button className="btn btn--solid option-cta" onClick={() => setOpen(true)} disabled={working}>
        store forever
      </button>
    );
  }
  if (!ready) {
    return (
      <p className="status" role="status">
        <Spinner /> getting the exact price…
      </p>
    );
  }

  const confirmed = publicOk && rightsOk;
  return (
    <div className="confirm">
      {ready.price && (
        <p className="price-line">
          <span className="dim">exact price </span>
          <strong>{formatUsdc(ready.price.maxAmountRequired)} usdc</strong>
          <span className="dim"> on base, paid from your wallet straight to the storage network.</span>
        </p>
      )}
      <label className="check">
        <input type="checkbox" checked={publicOk} onChange={(e) => setPublicOk(e.target.checked)} />
        <span>i understand anyone can see this file, and nobody can ever delete it. not even {BRAND}.</span>
      </label>
      <label className="check">
        <input type="checkbox" checked={rightsOk} onChange={(e) => setRightsOk(e.target.checked)} />
        <span>i have the right to publish this file, and it contains nothing illegal or private about others.</span>
      </label>
      {wallets ? (
        <>
          <p className="dim small">choose a wallet:</p>
          {wallets.map((w) => (
            <button key={w.name} className="btn option-cta" onClick={() => payWith(w)} disabled={working}>
              {w.name.toLowerCase()}
            </button>
          ))}
        </>
      ) : ready.price ? (
        <button className="btn btn--solid option-cta" onClick={startPayment} disabled={working || !confirmed}>
          pay {formatUsdc(ready.price.maxAmountRequired)} usdc & store
        </button>
      ) : (
        <button className="btn btn--solid option-cta" onClick={storeFree} disabled={working || !confirmed}>
          store forever
        </button>
      )}
      <button
        className="link small"
        onClick={() => {
          setOpen(false);
          setWallets(null);
        }}
      >
        cancel
      </button>
    </div>
  );
}

function storeError(err: unknown): string {
  if (declined(err)) return 'you declined in your wallet. nothing was paid or stored.';
  const msg = err instanceof Error ? err.message : String(err);
  if (msg.startsWith('low balance: ')) return msg.slice('low balance: '.length);
  if (/answered 402/.test(msg)) {
    return 'the storage network did not accept this. nothing was stored, and no payment went through. please try again, or get a free proof instead.';
  }
  if (/failed to fetch|network/i.test(msg)) {
    return 'the upload could not reach the storage network. check your connection and try again.';
  }
  return `the file could not be stored: ${msg}. please try again.`;
}

function Done({ proof, facts, onAgain }: { proof: Proof; facts: FileFacts; onAgain: () => void }) {
  return (
    <section className="done" aria-live="polite">
      <pre className="done-box" aria-hidden>
        {'+------------------------------+\n|  done. your proof is saved.  |\n+------------------------------+'}
      </pre>
      <h2 className="h2">your proof for {facts.name} is downloading.</h2>
      <p className="dim">
        it's a small file called <code>{proof.filename}</code>. it proves this exact file existed today.
      </p>
      <ol className="how">
        <li>
          <span className="how-n">01</span>
          <span>keep the proof next to your original file. you need both to prove anything.</span>
        </li>
        <li>
          <span className="how-n">02</span>
          <span>within a few hours, your proof is sealed into a bitcoin block. nothing else to do.</span>
        </li>
        <li>
          <span className="how-n">03</span>
          <span>
            anyone can check it later at{' '}
            <a href="https://opentimestamps.org" target="_blank" rel="noreferrer">
              opentimestamps.org
            </a>{' '}
            with both files.
          </span>
        </li>
      </ol>
      <div className="done-actions">
        <button className="btn" onClick={() => downloadBytes(proof.bytes, proof.filename)}>
          download again
        </button>
        <button className="btn btn--solid" onClick={onAgain}>
          upload another file
        </button>
      </div>
    </section>
  );
}

type Check = 'checking' | 'match' | 'mismatch' | 'later';

function Stored({ stored, onAgain }: { stored: StoredFile; onAgain: () => void }) {
  const link = permalink(stored.id);
  const [copied, setCopied] = useState(false);
  const [check, setCheck] = useState<Check>('checking');

  useEffect(() => {
    let cancelled = false;
    verifyStored(stored)
      .then((ok) => !cancelled && setCheck(ok ? 'match' : 'mismatch'))
      .catch(() => !cancelled && setCheck('later'));
    return () => {
      cancelled = true;
    };
  }, [stored]);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(link);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // Clipboard blocked: the link is shown in full to copy by hand.
    }
  };

  const receipt = () =>
    downloadBytes(new TextEncoder().encode(receiptJson(stored)), `${stored.name}.perm.json`, 'application/json');

  return (
    <section className="done" aria-live="polite">
      <pre className="done-box" aria-hidden>
        {'+--------------------------------+\n|  done. your file is permanent. |\n+--------------------------------+'}
      </pre>
      <h2 className="h2">{stored.name} is stored on arweave, forever.</h2>
      <p className="dim">this is its permanent link. anyone with it can open the file, today and in a hundred years.</p>
      <p className="permalink">
        <a href={link} target="_blank" rel="noreferrer">
          {link}
        </a>
      </p>
      <div className="done-actions done-actions--tight">
        <button className="btn" onClick={copy}>
          {copied ? 'copied' : 'copy link'}
        </button>
        <a className="btn" href={link} target="_blank" rel="noreferrer">
          open
        </a>
        <a className="btn" href={`/i/${encodeURIComponent(stored.id)}`}>
          view on {BRAND}
        </a>
        <button className="btn" onClick={receipt}>
          save receipt
        </button>
      </div>
      <ol className="how">
        <li>
          <span className="how-n">01</span>
          <span>
            {check === 'checking' && (
              <>
                <Spinner /> checking that the stored copy matches your file…
              </>
            )}
            {check === 'match' && <>[x] the stored copy matches your file, byte for byte.</>}
            {check === 'mismatch' && <>! the stored copy does not match your file. please store it again.</>}
            {check === 'later' && <>the copy is still on its way to the network. the link works within a few minutes.</>}
          </span>
        </li>
        <li>
          <span className="how-n">02</span>
          <span>
            the network settles it into arweave blocks over the next hour. nothing else to do.
            {stored.paid && (
              <>
                {' '}
                you paid {stored.paid.usdc} usdc on base
                {stored.paid.tx && (
                  <>
                    {' '}
                    (
                    <a href={`https://basescan.org/tx/${stored.paid.tx}`} target="_blank" rel="noreferrer">
                      payment
                    </a>
                    )
                  </>
                )}
                .
              </>
            )}
          </span>
        </li>
        <li>
          <span className="how-n">03</span>
          <span>keep the receipt: it holds the link and the fingerprint anyone can check the file against.</span>
        </li>
      </ol>
      <div className="done-actions">
        <button className="btn btn--solid" onClick={onAgain}>
          upload another file
        </button>
      </div>
    </section>
  );
}
