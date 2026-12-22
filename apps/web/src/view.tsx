import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { Spinner } from './ascii';
import { downloadBytes, formatBytes } from './format';
import type { Finding } from './findings';
import { Progress } from './progress-view';
import { MAX_VIEW_BYTES, NotFound, fileName, kindOf, parseRef, readRef, refId, refPath, viewPath, type Kind, type Read } from './read';

/** The first PERM inscription, offered as an example. */
export const GENESIS_ID = 'cf38affe98325fd5172caea88efba7934ddfcb86005c3d1405ff46526a547e79i0';

/** What the safety check's findings mean for someone looking at a file, not storing one. */
const NOTES: Record<string, { text: string; risky?: boolean }> = {
  program: { text: 'this is a program. it is never opened here. only run it if you trust who made it.', risky: true },
  script: { text: 'this looks like a script or installer: it runs code when it is opened on your device.', risky: true },
  archive: { text: 'this is a packed file, such as a zip or an office document. PERM cannot look inside it.', risky: true },
  'active-content': { text: 'this page contains code. here it is shown with all code switched off.', risky: true },
  'pdf-code': { text: 'this pdf contains code or actions that run when it is opened.', risky: true },
  'seed-phrase': { text: 'this contains what looks like a wallet recovery phrase. it is public: never use it for funds.' },
  'private-key': { text: 'this contains what looks like a private key. it is public: never use it.' },
  location: { text: 'this photo contains the place where it was taken.' },
};

type State =
  | { kind: 'idle' }
  | { kind: 'loading'; done: number; total: number }
  | { kind: 'error'; text: string }
  | { kind: 'done'; read: Read; findings: Finding[] };

const NETWORK_NAME = { bitcoin: 'bitcoin', litecoin: 'litecoin', arweave: 'arweave' } as const;

function when(time?: number): string {
  if (!time) return '';
  return new Date(time * 1000).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' });
}

export function View({ id, go }: { id: string | null; go: (path: string) => void }) {
  const [input, setInput] = useState(id ?? '');
  const [state, setState] = useState<State>({ kind: 'idle' });

  useEffect(() => {
    setInput(id ?? '');
    if (!id) {
      setState({ kind: 'idle' });
      return;
    }
    const ref = parseRef(id);
    if (!ref) {
      setState({ kind: 'error', text: 'this is not an inscription id, an arweave id or a link to one.' });
      return;
    }
    let cancelled = false;
    setState({ kind: 'loading', done: 0, total: 0 });
    (async () => {
      try {
        const read = await readRef(ref, (done, total) => !cancelled && setState({ kind: 'loading', done, total }));
        const { checkBytes } = await import('./preflight');
        const findings = read.bytes.length ? checkBytes(read.bytes, fileName(read), read.contentType) : [];
        if (!cancelled) setState({ kind: 'done', read, findings });
      } catch (err) {
        if (cancelled) return;
        const text =
          err instanceof NotFound
            ? `nothing found: ${err.message}. new items can take a few minutes to appear.`
            : (err as Error).message;
        setState({ kind: 'error', text });
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [id]);

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const ref = parseRef(input);
    if (!ref) setState({ kind: 'error', text: 'this is not an inscription id, an arweave id or a link to one.' });
    else go(refPath(ref));
  };

  return (
    <section className="tool" aria-labelledby="view-title">
      <h2 id="view-title" className="h2">
        view anything stored on chain
      </h2>
      <p className="dim">paste an inscription id, an arweave id, or a link to one. bitcoin, litecoin and arweave.</p>
      <form className="lookup" onSubmit={submit}>
        <input
          className="lookup-input"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder="inscription id, arweave id or link"
          aria-label="inscription id, arweave id or link"
          spellCheck={false}
          autoComplete="off"
        />
        <button className="btn btn--solid" type="submit">
          view
        </button>
      </form>
      {state.kind === 'idle' && (
        <p className="dim small">
          try the{' '}
          <button className="link" onClick={() => go(viewPath(GENESIS_ID))}>
            first PERM inscription
          </button>
          . inscription numbers (#123) need an indexer and are not supported: use the id.
        </p>
      )}
      {state.kind === 'loading' &&
        (state.total > 0 ? (
          <Progress label="reading from arweave" done={state.done} total={state.total} />
        ) : (
          <p className="status">
            <Spinner /> reading from the chain…
          </p>
        ))}
      {state.kind === 'error' && <p className="status status--err">! {state.text}</p>}
      {state.kind === 'done' && <Item read={state.read} findings={state.findings} />}
    </section>
  );
}

function Item({ read, findings }: { read: Read; findings: Finding[] }) {
  const id = refId(read.ref);
  const notes = findings.flatMap((f) => (NOTES[f.id] ? [NOTES[f.id]!] : []));
  const risky = notes.some((n) => n.risky);
  const isProgram = findings.some((f) => f.id === 'program');
  const kind: Kind = read.tooLarge || read.packed || isProgram ? 'other' : kindOf(read.contentType, read.bytes);
  const title = read.network === 'arweave' ? 'arweave item' : `${read.network} inscription`;
  const [askDownload, setAskDownload] = useState(false);
  const [copied, setCopied] = useState(false);

  const download = () => {
    if (risky && !askDownload) return setAskDownload(true);
    downloadBytes(read.bytes, fileName(read));
    setAskDownload(false);
  };
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(`${location.origin}${refPath(read.ref)}`);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // The address bar holds the same link.
    }
  };

  return (
    <article className="item" aria-live="polite">
      <h3 className="item-title">{title}</h3>
      <p className="permalink">{id}</p>
      <dl className="kv kv--wide">
        <dt>network</dt>
        <dd>{NETWORK_NAME[read.network]}</dd>
        <dt>block</dt>
        <dd>{read.block ? `${read.block.height.toLocaleString('en-US')} · ${when(read.block.time)}` : 'not confirmed yet'}</dd>
        <dt>type</dt>
        <dd>{read.contentType || 'not given'}</dd>
        <dt>size</dt>
        <dd>{formatBytes(read.tooLarge ? read.tooLarge.size : read.bytes.length)}</dd>
        {read.sha256 && (
          <>
            <dt>fingerprint</dt>
            <dd className="fingerprint">{read.sha256}</dd>
          </>
        )}
        {read.delegate && (
          <>
            <dt>shows</dt>
            <dd>
              the content of <a href={viewPath(read.delegate)}>{read.delegate.slice(0, 12)}…</a>, which it points to
            </dd>
          </>
        )}
      </dl>
      {read.checked && (
        <p className={read.proven ? 'checked' : 'checked dim'}>
          {read.proven ? '[x]' : '[ ]'} {read.checked}
        </p>
      )}
      {notes.length > 0 && (
        <ul className="findings">
          {notes.map((n) => (
            <li key={n.text} className={n.risky ? 'finding finding--block' : 'finding'}>
              <span className="finding-label">{n.risky ? 'careful' : 'note'}</span>
              <span>{n.text}</span>
            </li>
          ))}
        </ul>
      )}
      <figure className="chain-frame">
        <figcaption className="chain-frame-label">content from the chain, not from PERM</figcaption>
        <Preview read={read} kind={kind} />
      </figure>
      {askDownload && (
        <p className="notice">
          ! read the warning above first. downloading is safe on its own; opening this file is not, unless you trust who
          made it.
        </p>
      )}
      <div className="done-actions done-actions--tight">
        {!read.tooLarge && (
          <button className="btn" onClick={download}>
            {askDownload ? 'download anyway' : 'download'}
          </button>
        )}
        {askDownload && (
          <button className="btn" onClick={() => setAskDownload(false)}>
            cancel
          </button>
        )}
        <button className="btn" onClick={copy}>
          {copied ? 'copied' : 'copy link'}
        </button>
        <a className="btn" href={read.explorer} target="_blank" rel="noreferrer noopener">
          open in explorer
        </a>
      </div>
    </article>
  );
}

const TEXT_LIMIT = 200_000;

function Preview({ read, kind }: { read: Read; kind: Kind }) {
  const [shown, setShown] = useState(false);
  const url = useMemo(
    () => (['image', 'svg', 'audio', 'video'].includes(kind) ? URL.createObjectURL(new Blob([read.bytes as BlobPart], { type: read.contentType })) : null),
    [read, kind],
  );
  useEffect(
    () => () => {
      if (url) URL.revokeObjectURL(url);
    },
    [url],
  );

  if (read.tooLarge) {
    return (
      <p className="chain-frame-note">
        this item is {formatBytes(read.tooLarge.size)}, more than the {formatBytes(MAX_VIEW_BYTES)} the viewer opens.{' '}
        <a href={read.tooLarge.url} target="_blank" rel="noreferrer noopener">
          open it on {new URL(read.tooLarge.url).host}
        </a>
        .
      </p>
    );
  }
  if (read.packed) {
    return <p className="chain-frame-note">this was stored compressed ({read.packed}), which this browser cannot unpack. you can download it as it is stored.</p>;
  }
  if (kind === 'text' || kind === 'json') {
    let text = new TextDecoder().decode(read.bytes.subarray(0, TEXT_LIMIT));
    if (kind === 'json' && read.bytes.length <= TEXT_LIMIT) {
      try {
        text = JSON.stringify(JSON.parse(text), null, 2);
      } catch {
        // Shown as it is.
      }
    }
    return (
      <>
        <pre className="view-text">{text}</pre>
        {read.bytes.length > TEXT_LIMIT && <p className="chain-frame-note">showing the first {formatBytes(TEXT_LIMIT)}. download it to read the rest.</p>}
      </>
    );
  }
  if (kind === 'audio' && url) return <audio className="view-media" controls preload="metadata" src={url} />;
  if (kind === 'pdf') {
    return <p className="chain-frame-note">pdfs are not opened here, to keep this page safe. download it to read it in your own pdf reader.</p>;
  }
  if (kind === 'other') {
    return <p className="chain-frame-note">this kind of file is not shown here. its details are above, and you can download it.</p>;
  }

  if (!shown) {
    const what = kind === 'video' ? 'video' : kind === 'html' ? 'page' : 'image';
    return (
      <div className="reveal">
        <p className="dim small">hidden until you choose to see it: anyone can put anything on chain.</p>
        <button className="btn" onClick={() => setShown(true)}>
          show {what}
        </button>
      </div>
    );
  }
  if ((kind === 'image' || kind === 'svg') && url) return <img className="view-media" src={url} alt="" />;
  if (kind === 'video' && url) return <video className="view-media" controls preload="metadata" src={url} />;
  if (kind === 'html') {
    return (
      <>
        <iframe
          className="view-page"
          title="the stored page, with all code switched off"
          sandbox=""
          referrerPolicy="no-referrer"
          srcDoc={new TextDecoder().decode(read.bytes)}
        />
        <p className="chain-frame-note">shown with scripts, forms and outside resources switched off, so it may look incomplete.</p>
      </>
    );
  }
  return null;
}
