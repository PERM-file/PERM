import { useCallback, useEffect, useMemo, useRef, useState, type MouseEvent } from 'react';
import { CHAINS, disconnect, keptAt, loadPocket, mountPocketCard, openConnect, pictureAddress, POCKET, savePicture, shortAddress, shownAccount, watchAccount, type Shown } from '@perm/inscribe';
import { Rule, Spinner } from './ascii';
import { BRAND } from './brand';
import { forgetFiles, savedFiles, type SavedFile } from './files';
import { formatBytes } from './format';
import type { Job } from './jobs';
import { keptIn, outputsOf, type Kept, type Output } from './kept';
import { pocketNet, qrMarkup, swaps, useLitecoinPrice } from './pocket';
import { Picture } from './picture';
import { baseType, viewPath } from './read';

/** The dashboard: what a wallet keeps, what is in the pocket, and what is not finished. */

const PAGE = 12;

/** One file, from the chain, from this browser's list, or both. */
interface Tile {
  id: string;
  name: string | null;
  contentType: string;
  size: number;
  note: string;
  /** Read from the chain already: small enough to show. */
  bytes?: Uint8Array;
  /** Written from this browser, so its picture is no surprise. */
  mine: boolean;
}

const day = (at: number | string) => new Date(at).toLocaleDateString([], { dateStyle: 'medium' });

const KINDS: [RegExp, string][] = [
  [/^application\/x-permwiki$/, 'permWIKI article'],
  [/^image\//, 'picture'],
  [/^video\//, 'video'],
  [/^audio\//, 'sound'],
  [/^text\/html$/, 'web page'],
  [/^text\/|json$/, 'text'],
  [/pdf$/, 'pdf'],
];
const kindName = (type: string) => KINDS.find(([re]) => re.test(baseType(type)))?.[1] ?? 'file';
const SHOWABLE = /^image\/(png|jpeg|gif|webp|avif|bmp)$/;

export function Dashboard({ pocket, swap, pending, onResume, go }: { pocket: boolean; swap?: boolean; pending: Job[]; onResume: (job: Job) => void; go: (path: string) => void }) {
  const [turn, setTurn] = useState(0);
  useEffect(() => watchAccount(() => setTurn((n) => n + 1)), []);
  // Read again after every change: the turn is what makes them new.
  const { account, addresses, hasPocket } = useMemo(
    () => ({ account: shownAccount(), addresses: keptAt(), hasPocket: !!loadPocket() }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [turn],
  );
  const showPocket = hasPocket || (pocket && account?.kind === 'solana');

  /** Links inside the shared pocket part are plain ones: keep them on this page. */
  const stay = (e: MouseEvent) => {
    const a = (e.target as Element).closest('a');
    const href = a?.getAttribute('href');
    if (!href?.startsWith('/') || a!.target || e.metaKey || e.ctrlKey || e.shiftKey) return;
    e.preventDefault();
    go(href);
  };

  return (
    <section className="tool" aria-label="my wallet" onClick={stay}>
      {account ? (
        <Who account={account} />
      ) : (
        <div className="dash-start">
          <button className="btn btn--solid" onClick={() => openConnect({ pocket })}>
            connect wallet
          </button>
          <p className="dim small">solana or litecoin. it only shares your address: nothing to sign, nothing to pay.</p>
        </div>
      )}
      {pending.length > 0 && (
        <div>
          {pending.map((job) => (
            <p key={job.address} className="notice">
              ! <strong>{job.name}</strong> is not finished yet.{' '}
              <button className="btn btn--inline" onClick={() => onResume(job)}>
                finish it
              </button>
            </p>
          ))}
        </div>
      )}
      {showPocket && (
        <>
          <Rule index="$" label={`my ${POCKET.name}`} />
          <PocketCard swap={swap} />
        </>
      )}
      <Files addresses={addresses} account={account} go={go} turn={turn} pocketOffered={pocket} />
    </section>
  );
}

function Who({ account }: { account: Shown }) {
  const [copied, setCopied] = useState(false);
  const wallet = loadPocket()?.wallet;
  const what = { solana: 'solana', litecoin: 'litecoin', pocket: `${POCKET.name}, litecoin` }[account.kind];
  const looking = account.kind === 'litecoin' && account.viewing;
  const picture = pictureAddress();
  return (
    <div className={picture ? 'dash-who dash-who--picture' : 'dash-who'}>
      {picture && <Picture address={picture} />}
      <h2 className="h2">{looking ? 'looking at an address' : account.name || `your ${POCKET.name}`}</h2>
      <p>
        <span title={account.address}>{shortAddress(account.address)}</span> <span className="dim">{what}</span>
      </p>
      <p className="dash-acts">
        <button
          className="link"
          onClick={() =>
            navigator.clipboard.writeText(account.address).then(
              () => {
                setCopied(true);
                setTimeout(() => setCopied(false), 2000);
              },
              () => {},
            )
          }
        >
          {copied ? 'copied' : 'copy address'}
        </button>
        {picture && (
          <>
            <button className="link" onClick={() => savePicture(picture, true)}>
              save picture
            </button>
            <button className="link" onClick={() => savePicture(picture, false)}>
              save it in white
            </button>
          </>
        )}
        {!picture && (
          <button className="link" onClick={() => openConnect({ pocket: false })}>
            connect {wallet} again for your picture
          </button>
        )}
        {account.kind === 'pocket' && !wallet ? (
          <button className="link" onClick={() => openConnect({ pocket: false })}>
            connect a wallet too
          </button>
        ) : (
          <button className="link" onClick={disconnect}>
            disconnect
          </button>
        )}
      </p>
      {picture && (
        <p className="dim small">
          {looking ? 'the picture of this address' : 'your profile picture'}, the same on perm.cx and permWIKI. it is made from the address: whoever compares the two can tell that they belong together.
        </p>
      )}
      {wallet && <p className="dim small">disconnecting also closes your {POCKET.name} in this browser. the money stays in it, and {wallet} opens it again.</p>}
    </div>
  );
}

function PocketCard({ swap }: { swap?: boolean }) {
  const box = useRef<HTMLDivElement>(null);
  const price = useLitecoinPrice();
  const now = useRef(price);
  now.current = price;
  useEffect(
    () =>
      mountPocketCard(box.current!, {
        net: pocketNet,
        qr: qrMarkup,
        usd: (v) => (now.current ? (Number(v) / 1e8) * now.current : null),
        ...(swap ? { swap: swaps } : {}),
      }),
    // A price that arrives later is shown right away.
    [swap, price],
  );
  return <div ref={box} />;
}

type Loaded = { outputs: Output[]; shown: number; kept: Kept[]; failed: boolean };

function Files({ addresses, account, go, turn, pocketOffered }: { addresses: string[]; account: Shown | null; go: (path: string) => void; turn: number; pocketOffered: boolean }) {
  const [saved, setSaved] = useState<SavedFile[]>(savedFiles);
  const [state, setState] = useState<Loaded | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [pictures, setPictures] = useState(false);
  const run = useRef(0);
  const where = addresses.join();

  const load = useCallback(async (from: Loaded | null, list: string) => {
    const mine = ++run.current;
    setLoading(true);
    setError(null);
    try {
      const outputs = from?.outputs ?? (await Promise.all(list.split(',').map((a) => outputsOf('litecoin', a)))).flat();
      const start = from?.shown ?? 0;
      const next: (Kept | null | 'failed')[] = [];
      const page = outputs.slice(start, start + PAGE);
      // A few at a time, so that the public explorer does not refuse.
      for (let i = 0; i < page.length; i += 3) {
        next.push(...(await Promise.all(page.slice(i, i + 3).map((o) => keptIn('litecoin', o).catch(() => 'failed' as const)))));
        if (run.current !== mine) return;
      }
      setState({
        outputs,
        shown: start + page.length,
        kept: [...(from?.kept ?? []), ...next.filter((k): k is Kept => !!k && k !== 'failed')],
        failed: !!from?.failed || next.includes('failed'),
      });
    } catch (err) {
      if (run.current === mine) setError(err instanceof TypeError || (err as Error).name === 'TimeoutError' ? 'the litecoin network does not answer right now.' : (err as Error).message);
    } finally {
      if (run.current === mine) setLoading(false);
    }
  }, []);

  useEffect(() => {
    setState(null);
    setError(null);
    if (where) void load(null, where);
    else {
      run.current++;
      setLoading(false);
    }
  }, [where, load]);

  useEffect(() => setSaved(savedFiles()), [turn]);

  const names = new Map(saved.map((f) => [f.id, f]));
  const kept: Tile[] = (state?.kept ?? []).map((k) => {
    const known = names.get(k.id);
    return {
      id: k.id,
      name: known?.name ?? null,
      contentType: k.contentType,
      size: k.bytes.length,
      note: k.at ? day(k.at) : k.confirmed ? 'litecoin' : 'waiting for its block',
      mine: !!known,
      ...(k.packed ? {} : { bytes: k.bytes }),
    };
  });
  const inWallet = new Set(kept.map((t) => t.id));
  const others: Tile[] = saved
    .filter((f) => !inWallet.has(f.id) && !(state === null && where && f.to && addresses.includes(f.to)))
    .map((f) => ({
      id: f.id,
      name: f.name,
      contentType: f.contentType,
      size: f.size,
      note: `${f.network}, ${day(f.at)}${f.to && !addresses.includes(f.to) ? `, sent to ${shortAddress(f.to)}` : ''}`,
      mine: true,
    }));
  const hidden = !pictures && kept.some((t) => !t.mine && t.bytes && SHOWABLE.test(baseType(t.contentType)));
  const more = state && state.shown < state.outputs.length;

  return (
    <>
      <Rule index="*" label="my files" />
      {where ? (
        <>
          {state && (
            <p>
              <strong>
                {kept.length}
                {more ? '+' : ''} {kept.length === 1 && !more ? 'file' : 'files'}
              </strong>{' '}
              on {CHAINS.litecoin.name}, {formatBytes(kept.reduce((n, t) => n + t.size, 0))}. kept {addresses.length > 1 ? `in your wallet and your ${POCKET.name}` : loadPocket()?.keep === addresses[0] ? `in your ${POCKET.name}` : 'at this address'}, forever readable by anyone.
            </p>
          )}
          {state && kept.length === 0 && !more && !state.failed && (
            <p className="dim">
              no files here yet.{' '}
              <button className="link" onClick={() => go('/')}>
                save your first one
              </button>
            </p>
          )}
          <Tiles tiles={kept} pictures={pictures} go={go} />
          {loading && (
            <p className="status" role="status">
              <Spinner /> reading your files from the chain…
            </p>
          )}
          {!loading && (more || hidden) && (
            <p className="dash-acts">
              {more && (
                <button className="btn" onClick={() => void load(state, where)}>
                  show more
                </button>
              )}
              {hidden && (
                <button className="btn" onClick={() => setPictures(true)}>
                  show pictures
                </button>
              )}
            </p>
          )}
          {hidden && <p className="dim small">anyone can send an inscription to an address, so pictures that were not made in this browser wait for your click.</p>}
          {!loading && (error || state?.failed) && (
            <p className="status status--err">
              ! {error ?? 'some files could not be read just now.'}{' '}
              <button className="link" onClick={() => void load(null, where)}>
                try again
              </button>
            </p>
          )}
        </>
      ) : account?.kind === 'solana' ? (
        <p className="dim">
          {pocketOffered
            ? `your files are written on litecoin, so they are not listed under your solana address. your ${POCKET.name} keeps them: open it above and they show up here, on any device.`
            : 'your files are written on litecoin, so they are not listed under your solana address. connect the litecoin wallet that keeps them.'}
        </p>
      ) : (
        <p className="dim">connect the wallet that keeps your inscriptions to see them here.</p>
      )}
      {others.length > 0 && (
        <>
          <Rule index="+" label="also saved from this browser" />
          <Tiles tiles={others} pictures={false} go={go} />
          <p className="dim small">
            this list and its file names exist only in this browser.{' '}
            <button
              className="link"
              onClick={() => {
                forgetFiles();
                setSaved([]);
              }}
            >
              forget the list
            </button>
            . the files stay where they are, {BRAND} can't remove them.
          </p>
        </>
      )}
    </>
  );
}

function Tiles({ tiles, pictures, go }: { tiles: Tile[]; pictures: boolean; go: (path: string) => void }) {
  if (!tiles.length) return null;
  return (
    <ul className="filed">
      {tiles.map((t) => (
        <li key={t.id}>
          <a
            href={viewPath(t.id)}
            onClick={(e) => {
              if (e.metaKey || e.ctrlKey || e.shiftKey) return;
              e.preventDefault();
              e.stopPropagation();
              go(viewPath(t.id));
            }}
          >
            <Thumb tile={t} show={pictures || t.mine} />
            <strong className="tile-name">{t.name ?? kindName(t.contentType)}</strong>
            <span className="dim small">
              {formatBytes(t.size)}, {t.note}
            </span>
          </a>
        </li>
      ))}
    </ul>
  );
}

/** Pictures are drawn on a canvas, and text is only its first lines: nothing in a file ever runs. */
function Thumb({ tile, show }: { tile: Tile; show: boolean }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [drawn, setDrawn] = useState(false);
  const type = baseType(tile.contentType);
  const picture = show && !!tile.bytes && SHOWABLE.test(type);
  const text = useMemo(() => (tile.bytes && type === 'text/plain' ? new TextDecoder().decode(tile.bytes.subarray(0, 600)) : null), [tile.bytes, type]);
  useEffect(() => {
    if (!picture) return;
    let gone = false;
    createImageBitmap(new Blob([tile.bytes as BlobPart], { type }), { resizeWidth: 400, resizeQuality: 'medium' })
      .then((bmp) => {
        const c = canvas.current;
        if (!gone && c) {
          c.width = bmp.width;
          c.height = bmp.height;
          c.getContext('2d')?.drawImage(bmp, 0, 0);
          setDrawn(true);
        }
        bmp.close();
      })
      .catch(() => {
        // Damaged or unsupported: its kind is shown instead.
      });
    return () => {
      gone = true;
    };
  }, [picture, tile.bytes, type]);
  return (
    <span className="tile-face" aria-hidden>
      <canvas ref={canvas} hidden={!drawn} />
      {!drawn && (text ? <span className="tile-text">{text}</span> : <span className="dim">{kindName(type)}</span>)}
    </span>
  );
}
