import { useEffect, useRef, useState } from 'react';
import { anchorFingerprint, getConfig, getQuotes, type AppConfig, type QuoteResponse, type Tier } from './api';
import { Rule, Spinner, gradeMeter } from './ascii';
import { BRAND, LOGO, REPO_URL, TAGLINE } from './brand';
import { Faq } from './faq';
import { base64ToBytes, downloadBytes, formatBytes, formatUsd } from './format';
import { hashFile, type FileFacts } from './hash';
import { AllNetworks } from './networks';
import { keepOptions, type KeepOption } from './options';
import { permalink, receiptJson, storeOnArweave, verifyStored, type StoredFile } from './store';
import { useTheme } from './theme';

type Step = 'upload' | 'choose' | 'done';
type Proof = { bytes: Uint8Array; filename: string };
type Result = { kind: 'proof'; proof: Proof } | { kind: 'stored'; stored: StoredFile };

export function App() {
  const { theme, toggle } = useTheme();
  const [file, setFile] = useState<File | null>(null);
  const [facts, setFacts] = useState<FileFacts | null>(null);
  const [reading, setReading] = useState<number | null>(null);
  const [tier, setTier] = useState<Tier>('normal');
  const [quotes, setQuotes] = useState<QuoteResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [working, setWorking] = useState(false);
  const [result, setResult] = useState<Result | null>(null);
  const [storing, setStoring] = useState(false);
  const [config, setConfig] = useState<AppConfig>({ arweaveStorage: false, arweaveFreeBytes: 0 });
  const [showAll, setShowAll] = useState(false);

  const step: Step = result ? 'done' : file ? 'choose' : 'upload';

  useEffect(() => {
    getConfig().then(setConfig);
  }, []);

  const reset = () => {
    setFile(null);
    setFacts(null);
    setQuotes(null);
    setResult(null);
    setStoring(false);
    setError(null);
    setShowAll(false);
    window.scrollTo({ top: 0 });
  };

  const onFile = async (f: File) => {
    reset();
    setFile(f);
    setReading(0);
    try {
      setFacts(await hashFile(f, setReading));
    } catch (err) {
      setError(`could not read this file: ${(err as Error).message}`);
    } finally {
      setReading(null);
    }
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

  const store = async () => {
    if (!file || !facts) return;
    setWorking(true);
    setStoring(true);
    setError(null);
    try {
      const stored = await storeOnArweave(file, facts);
      setResult({ kind: 'stored', stored });
      window.scrollTo({ top: 0 });
    } catch (err) {
      setError(storeError(err));
    } finally {
      setWorking(false);
      setStoring(false);
    }
  };

  return (
    <div className="page">
      <header className="top">
        <button className="logo" onClick={reset} aria-label={`${BRAND}, start over`}>
          <img className="logo-mark ink" src="/mark.png" alt="" width={14} height={24} />
          <span>
            {BRAND}
            <span className="cursor" aria-hidden>
              _
            </span>
          </span>
        </button>
        <nav className="nav">
          {step === 'upload' && <a href="#how">how it works</a>}
          <a href="#faq">faq</a>
          <button className="btn" onClick={toggle} aria-label={`switch to ${theme === 'day' ? 'night' : 'day'} mode`}>
            {theme === 'day' ? 'night' : 'day'}
          </button>
        </nav>
      </header>

      {step === 'upload' && (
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
            <h1>{TAGLINE}</h1>
            <p className="lead">
              make any file permanent on public blockchains, where nobody can delete it.
              <br />
              free proof, or permanent storage at the network's own price. no account, no fees added.
            </p>
          </div>
        </section>
      )}

      <Steps step={step} />

      {step === 'upload' && <DropZone onFile={onFile} />}

      {step === 'choose' && file && (
        <>
          <FileCard file={file} facts={facts} reading={reading} onReplace={onFile} />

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
                    {keepOptions(quotes.quotes, config).map((o) => (
                      <OptionCard
                        key={o.key}
                        o={o}
                        onProof={getProof}
                        onStore={store}
                        working={working}
                        storing={storing}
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

      <Rule index="?" label="questions" />
      <div id="faq">
        <Faq />
      </div>

      <footer className="foot">
        <Rule />
        <p>stored files are public and can never be deleted. not by you, not by us.</p>
        <p className="dim">
          {BRAND} · open source ·{' '}
          <a href={REPO_URL} target="_blank" rel="noreferrer">
            github
          </a>
        </p>
      </footer>
    </div>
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
      <pre className="drop-art" aria-hidden>
        {'   ^\n  /|\\\n   |'}
      </pre>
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
        {reading !== null && (
          <p className="status">
            <Spinner /> reading on your device {Math.floor(reading * 100)}%
          </p>
        )}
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
    </section>
  );
}

function OptionCard({
  o,
  onProof,
  onStore,
  working,
  storing,
}: {
  o: KeepOption;
  onProof: () => void;
  onStore: () => void;
  working: boolean;
  storing: boolean;
}) {
  const free = o.quote.totalUsd === 0;
  return (
    <article className={`option${o.key === 'proof' ? ' option--main' : ''}`}>
      <div className="option-head">
        <h3>{o.title}</h3>
        <span className="option-price">{free ? 'free' : formatUsd(o.quote.totalUsd)}</span>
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
      ) : o.key === 'proof' ? (
        <button className="btn btn--solid option-cta" onClick={onProof} disabled={working}>
          {working && !storing ? 'sealing your proof…' : 'get free proof'}
        </button>
      ) : (
        <StoreConfirm onStore={onStore} working={working} storing={storing} />
      )}
    </article>
  );
}

/** Storing is final, so the user confirms both facts before anything leaves the device. */
function StoreConfirm({ onStore, working, storing }: { onStore: () => void; working: boolean; storing: boolean }) {
  const [open, setOpen] = useState(false);
  const [publicOk, setPublicOk] = useState(false);
  const [rightsOk, setRightsOk] = useState(false);

  if (storing) {
    return (
      <p className="status" role="status">
        <Spinner /> storing your file forever…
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
  return (
    <div className="confirm">
      <label className="check">
        <input type="checkbox" checked={publicOk} onChange={(e) => setPublicOk(e.target.checked)} />
        <span>i understand anyone can see this file, and nobody can ever delete it. not even {BRAND}.</span>
      </label>
      <label className="check">
        <input type="checkbox" checked={rightsOk} onChange={(e) => setRightsOk(e.target.checked)} />
        <span>i have the right to publish this file, and it contains nothing illegal or private about others.</span>
      </label>
      <button className="btn btn--solid option-cta" onClick={onStore} disabled={working || !publicOk || !rightsOk}>
        store forever
      </button>
      <button className="link small" onClick={() => setOpen(false)}>
        cancel
      </button>
    </div>
  );
}

function storeError(err: unknown): string {
  const msg = err instanceof Error ? err.message : String(err);
  if (/402|insufficient|balance/i.test(msg)) {
    return 'the free storage limit was reached for now. please try again later, or get a free proof instead.';
  }
  if (/failed to fetch|network/i.test(msg)) {
    return 'the upload could not reach the storage network. check your connection and try again.';
  }
  return `the file could not be stored: ${msg}. nothing was charged. please try again.`;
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
          <span>the network settles it into arweave blocks over the next hour. nothing else to do.</span>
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
