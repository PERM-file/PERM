import { useEffect, useRef, useState, type FormEvent } from 'react';
import { upgradeTimestamp } from './api';
import { Spinner } from './ascii';
import { downloadBytes } from './format';
import { hashFile } from './hash';
import { digestMatches, parseOts, serializeOts, upgradeProof, verifyProof, type OtsFile, type Verdict } from './ots-verify';
import { Progress } from './progress-view';
import { findOnArweave, parseRef, readRef, refId, refPath, viewPath } from './read';

type Mark = 'ok' | 'no' | 'bad' | 'wait';
const MARK: Record<Mark, string> = { ok: '[x]', no: '[ ]', bad: '[!]', wait: '[~]' };

interface Row {
  mark: Mark;
  title: string;
  body: React.ReactNode;
}

const isOts = async (f: File) => {
  if (f.name.toLowerCase().endsWith('.ots')) return true;
  const head = new Uint8Array(await f.slice(0, 8).arrayBuffer());
  return head[0] === 0x00 && head[1] === 0x4f && head[2] === 0x70; // "\0Op", the start of the proof header
};

const date = (time: number) => new Date(time * 1000).toLocaleString([], { dateStyle: 'long', timeStyle: 'short' });

export function Verify({ go }: { go: (path: string) => void }) {
  const [file, setFile] = useState<File | null>(null);
  const [proofFile, setProofFile] = useState<File | null>(null);
  const [reading, setReading] = useState<number | null>(null);
  const [sha, setSha] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [proof, setProof] = useState<Row | null>(null);
  const [arweave, setArweave] = useState<Row | null>(null);
  const [idInput, setIdInput] = useState('');
  const [compare, setCompare] = useState<Row | null>(null);
  const [over, setOver] = useState(false);
  const input = useRef<HTMLInputElement>(null);

  const add = async (files: FileList | File[]) => {
    setError(null);
    for (const f of Array.from(files)) {
      if (await isOts(f)) setProofFile(f);
      else {
        setFile(f);
        setSha(null);
        setCompare(null);
      }
    }
  };

  // Fingerprint the file on this device.
  useEffect(() => {
    if (!file) return;
    let cancelled = false;
    setReading(0);
    hashFile(file, (s) => !cancelled && setReading(s))
      .then((facts) => !cancelled && setSha(facts.sha256))
      .catch((err: Error) => !cancelled && setError(`could not read this file: ${err.message}`))
      .finally(() => !cancelled && setReading(null));
    return () => {
      cancelled = true;
    };
  }, [file]);

  // Was it stored on Arweave? PERM tags every upload with the file's fingerprint.
  useEffect(() => {
    if (!sha) return setArweave(null);
    let cancelled = false;
    setArweave({ mark: 'wait', title: 'arweave', body: 'searching…' });
    findOnArweave(sha)
      .then((found) => {
        if (cancelled) return;
        setArweave(
          found.length
            ? {
                mark: 'ok',
                title: 'arweave',
                body: (
                  <>
                    stored {found.length === 1 ? 'once' : `${found.length} times`}:{' '}
                    {found.map((f, i) => (
                      <span key={f.id}>
                        {i > 0 && ', '}
                        <a href={viewPath(f.id)} onClick={(e) => (e.preventDefault(), go(viewPath(f.id)))}>
                          {f.id.slice(0, 10)}…
                        </a>
                        {f.time ? ` (${new Date(f.time * 1000).toLocaleDateString()})` : ' (new)'}
                      </span>
                    ))}
                  </>
                ),
              }
            : { mark: 'no', title: 'arweave', body: 'no copy found that was stored with this fingerprint, as PERM stores files.' },
        );
      })
      .catch((err: Error) => !cancelled && setArweave({ mark: 'bad', title: 'arweave', body: `could not search: ${err.message}` }));
    return () => {
      cancelled = true;
    };
  }, [sha, go]);

  // Check the free proof against Bitcoin, completing it first if it is still pending.
  useEffect(() => {
    if (!proofFile) return setProof(null);
    let cancelled = false;
    const show = (r: Row) => !cancelled && setProof(r);
    (async () => {
      show({ mark: 'wait', title: 'free proof', body: 'checking against bitcoin…' });
      let f: OtsFile;
      try {
        f = parseOts(new Uint8Array(await proofFile.arrayBuffer()));
      } catch (err) {
        return show({ mark: 'bad', title: 'free proof', body: (err as Error).message });
      }
      const belongs = sha ? digestMatches(f, sha) : null;
      if (belongs === false) {
        return show({ mark: 'bad', title: 'free proof', body: `${proofFile.name} is a proof for a different file.` });
      }
      try {
        let verdict: Verdict = await verifyProof(f);
        let completed: Uint8Array | null = null;
        if (verdict.kind === 'pending' && (await upgradeProof(f, upgradeTimestamp)) > 0) {
          verdict = await verifyProof(f);
          if (verdict.kind === 'confirmed') completed = serializeOts(f);
        }
        const forFile = sha ? '' : ' drop the original file too, to check that this proof belongs to it.';
        if (verdict.kind === 'confirmed') {
          show({
            mark: sha ? 'ok' : 'wait',
            title: 'free proof',
            body: (
              <>
                {sha ? 'this exact file' : 'the file in this proof'} existed by {date(verdict.time)}, sealed in {verdict.chain} block{' '}
                {verdict.height.toLocaleString('en-US')}. checked against the block itself.{forFile}
                {completed && (
                  <>
                    {' '}
                    the proof was still pending and is now complete:{' '}
                    <button className="link" onClick={() => downloadBytes(completed!, proofFile.name)}>
                      save the completed proof
                    </button>
                    .
                  </>
                )}
              </>
            ),
          });
        } else if (verdict.kind === 'pending') {
          show({
            mark: 'wait',
            title: 'free proof',
            body: `the proof is valid and waiting to reach bitcoin, which takes a few hours after it is made. try again later.${forFile}`,
          });
        } else if (verdict.kind === 'mismatch') {
          show({ mark: 'bad', title: 'free proof', body: `the proof does not match ${verdict.chain} block ${verdict.height.toLocaleString('en-US')}.` });
        } else {
          show({ mark: 'bad', title: 'free proof', body: 'this proof holds no attestation PERM can check.' });
        }
      } catch (err) {
        show({ mark: 'bad', title: 'free proof', body: `could not check it right now: ${(err as Error).message}` });
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [proofFile, sha]);

  const check = async (e: FormEvent) => {
    e.preventDefault();
    const ref = parseRef(idInput);
    if (!ref) return setCompare({ mark: 'bad', title: 'compare', body: 'this is not an inscription id, an arweave id or a link to one.' });
    if (!sha) return;
    setCompare({ mark: 'wait', title: 'compare', body: 'reading from the chain…' });
    try {
      const read = await readRef(ref);
      const id = refId(ref);
      const link = (
        <a href={refPath(ref)} onClick={(ev) => (ev.preventDefault(), go(refPath(ref)))}>
          {id.slice(0, 12)}…
        </a>
      );
      if (read.tooLarge) setCompare({ mark: 'bad', title: 'compare', body: <>{link} is too large for the viewer to compare.</> });
      else if (read.sha256 === sha) setCompare({ mark: 'ok', title: 'compare', body: <>this file is exactly what {link} holds, byte for byte.</> });
      else setCompare({ mark: 'bad', title: 'compare', body: <>{link} holds a different file (fingerprint {read.sha256.slice(0, 12)}…).</> });
    } catch (err) {
      setCompare({ mark: 'bad', title: 'compare', body: (err as Error).message });
    }
  };

  const rows = [proofFile ? proof : null, arweave, compare].filter((r): r is Row => !!r);

  return (
    <section className="tool" aria-labelledby="verify-title">
      <h2 id="verify-title" className="h2">
        check a file
      </h2>
      <p className="dim">
        find out whether a file was proven or stored, and when. drop the file, and its .ots proof if you have one. the file is
        read on your device and never uploaded.
      </p>
      <section
        className={`drop drop--small${over ? ' drop--on' : ''}`}
        role="button"
        tabIndex={0}
        aria-label="choose the file to check, and its proof"
        onClick={() => input.current?.click()}
        onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && (e.preventDefault(), input.current?.click())}
        onDragOver={(e) => (e.preventDefault(), setOver(true))}
        onDragLeave={() => setOver(false)}
        onDrop={(e) => {
          e.preventDefault();
          setOver(false);
          add(e.dataTransfer.files);
        }}
      >
        <input
          ref={input}
          type="file"
          multiple
          hidden
          onChange={(e) => {
            if (e.target.files) add(e.target.files);
            e.target.value = '';
          }}
        />
        <span className="drop-main">drop the file here</span>
        <span className="btn btn--solid">choose files</span>
        <span className="dim small">add its .ots proof too, if you made a free proof</span>
      </section>

      {(file || proofFile) && (
        <dl className="kv kv--wide verify-files">
          {file && (
            <>
              <dt>file</dt>
              <dd>
                {file.name}
                {sha && <span className="fingerprint dim"> · {sha}</span>}
              </dd>
            </>
          )}
          {proofFile && (
            <>
              <dt>proof</dt>
              <dd>{proofFile.name}</dd>
            </>
          )}
        </dl>
      )}
      {reading !== null && file && <Progress label="reading on your device" done={Math.round(reading * file.size)} total={file.size} />}
      {error && <p className="status status--err">! {error}</p>}

      {rows.length > 0 && (
        <ul className="checks">
          {rows.map((r) => (
            <li key={r.title} className={`check-row check-row--${r.mark}`}>
              <span className="check-mark">{r.mark === 'wait' && typeof r.body === 'string' && r.body.endsWith('…') ? <Spinner /> : MARK[r.mark]}</span>
              <span>
                <strong>{r.title}</strong> <span className="check-body">{r.body}</span>
              </span>
            </li>
          ))}
        </ul>
      )}

      {sha && (
        <form className="lookup" onSubmit={check}>
          <label className="dim small lookup-label" htmlFor="compare-id">
            bitcoin and litecoin cannot be searched by fingerprint. to check an inscription, paste its id:
          </label>
          <input
            id="compare-id"
            className="lookup-input"
            value={idInput}
            onChange={(e) => setIdInput(e.target.value)}
            placeholder="inscription id, arweave id or link"
            spellCheck={false}
            autoComplete="off"
          />
          <button className="btn btn--solid" type="submit">
            compare
          </button>
        </form>
      )}
    </section>
  );
}
