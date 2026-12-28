import { useEffect, useMemo, useRef, useState } from 'react';
import { encode as qrEncode } from 'uqr';
import { hex } from '@scure/base';
import { sha256 } from '@noble/hashes/sha2.js';
import type { JsonQuote } from './api';
import { Spinner } from './ascii';
import { BRAND } from './brand';
import { findCoinWallets, declinedInWallet, type CoinWallet } from '@perm/inscribe';
import { downloadBytes, formatUsd } from './format';
import type { FileFacts } from './hash';
import { backupFilename, backupJson, jobFromPlan, planFromJob, removeJob, saveJob, type Job } from './jobs';
import {
  broadcast,
  buildRefund,
  buildReveal,
  CHAINS,
  checkAddress,
  feeRate as liveFeeRate,
  fetchTxHex,
  formatCoins,
  inscriptionId,
  isKnown,
  isTaproot,
  paymentsTo,
  planInscription,
  readInscription,
  type Chain,
  type Plan,
  type Utxo,
} from '@perm/inscribe';

export interface Inscribed {
  chain: Chain;
  name: string;
  sha256: string;
  contentType: string;
  size: number;
  destination: string;
  revealTxid: string;
  /** Total the visitor sent to the inscription address. */
  paid: string;
}

/** USD for one whole coin, worked out from the quote the page already shows. */
export function usdPerCoin(quote: JsonQuote | undefined): number | undefined {
  if (!quote) return undefined;
  const coins = Number(quote.network.value) / 10 ** quote.network.decimals;
  return coins > 0 ? quote.networkUsd / coins : undefined;
}

const coins = (chain: Chain, v: bigint) => `${formatCoins(v)} ${CHAINS[chain].symbol}`;
const usd = (v: bigint, rate?: number) => (rate ? ` (≈ ${formatUsd((Number(v) / 1e8) * rate)})` : '');

/**
 * Step one: where the inscription goes, the exact price, and the two facts
 * the visitor must accept. Nothing is paid here; the next step shows where to pay.
 */
export function InscribeFlow({
  chain,
  file,
  facts,
  quote,
  working,
  onBusy,
  onDone,
  onError,
}: {
  chain: Chain;
  file: File;
  facts: FileFacts;
  quote: JsonQuote;
  working: boolean;
  onBusy: (busy: boolean) => void;
  onDone: (r: Inscribed) => void;
  onError: (msg: string) => void;
}) {
  const info = CHAINS[chain];
  const [open, setOpen] = useState(false);
  const [body, setBody] = useState<Uint8Array | null>(null);
  const [rate, setRate] = useState<number | null>(null);
  const [destination, setDestination] = useState('');
  const [wallet, setWallet] = useState<CoinWallet | null>(null);
  const [publicOk, setPublicOk] = useState(false);
  const [rightsOk, setRightsOk] = useState(false);
  const [job, setJob] = useState<Job | null>(null);
  const [connecting, setConnecting] = useState<string | null>(null);
  const wallets = useMemo(() => (open ? findCoinWallets(chain) : []), [open, chain]);
  const perCoin = usdPerCoin(quote);

  useEffect(() => {
    if (!open || (body && rate)) return;
    let cancelled = false;
    Promise.all([file.arrayBuffer(), liveFeeRate(chain)])
      .then(([buf, r]) => {
        if (cancelled) return;
        setBody(new Uint8Array(buf));
        setRate(r);
      })
      .catch((err: Error) => {
        if (cancelled) return;
        setOpen(false);
        onError(`could not reach the ${info.name} network for today's fee: ${err.message}. please try again.`);
      });
    return () => {
      cancelled = true;
    };
  }, [open, body, rate, file, chain, info.name, onError]);

  const addressError = useMemo(() => {
    if (!destination.trim()) return null;
    try {
      checkAddress(chain, destination);
      return null;
    } catch (err) {
      return (err as Error).message;
    }
  }, [chain, destination]);

  const plan: Plan | null = useMemo(() => {
    if (!body || !rate || !destination.trim() || addressError) return null;
    try {
      return planInscription(chain, { contentType: contentTypeOf(facts), body, destination, feeRate: rate });
    } catch {
      return null;
    }
    // A new key per address or fee change: each plan is its own one-time address.
  }, [body, rate, destination, addressError, chain, facts]);

  if (job) {
    return (
      <PayAndReveal
        job={job}
        wallet={wallet}
        perCoin={perCoin}
        onBusy={onBusy}
        onDone={onDone}
        onError={onError}
        onClose={() => {
          setJob(null);
          setOpen(false);
        }}
      />
    );
  }

  if (!open) {
    return (
      <button className="btn btn--solid option-cta" onClick={() => setOpen(true)} disabled={working}>
        inscribe on {info.name}
      </button>
    );
  }
  if (!body || !rate) {
    return (
      <p className="status" role="status">
        <Spinner /> getting today's {info.name} fee…
      </p>
    );
  }

  const useWallet = async (w: CoinWallet) => {
    setConnecting(w.name);
    try {
      const a = await w.addresses();
      const address = a.ordinals ?? a.payment;
      if (!address) throw new Error(`${w.name} did not share a ${info.name} address`);
      setDestination(address);
      setWallet(w);
    } catch (err) {
      onError(declinedInWallet(err) ? 'you declined in your wallet. nothing was shared or paid.' : (err as Error).message);
    } finally {
      setConnecting(null);
    }
  };

  const confirmed = publicOk && rightsOk && !!plan;
  const start = () => {
    if (!plan) return;
    const j = jobFromPlan(plan, { name: facts.name, sha256: facts.sha256 });
    saveJob(j);
    setJob(j);
  };

  return (
    <div className="confirm">
      <label className="field">
        <span className="small">your {info.name} address. the inscription is sent here.</span>
        <input
          type="text"
          inputMode="text"
          autoComplete="off"
          spellCheck={false}
          placeholder={`${info.network.bech32}1p…`}
          value={destination}
          onChange={(e) => setDestination(e.target.value)}
          aria-invalid={!!addressError}
        />
      </label>
      {wallets.length > 0 && (
        <p className="small wallets">
          {connecting ? (
            <>
              <Spinner /> connecting to {connecting}…
            </>
          ) : (
            <>
              <span className="dim">or fill it from </span>
              {wallets.map((w) => (
                <button key={w.id} className="btn btn--inline" onClick={() => useWallet(w)}>
                  {w.name.toLowerCase()}
                </button>
              ))}
            </>
          )}
        </p>
      )}
      {addressError && <p className="small status--err">! {addressError}</p>}
      {!addressError && destination.trim() && !isTaproot(chain, destination) && (
        <p className="small warn">
          ! this is not a taproot address ({info.network.bech32}1p…). a wallet without ordinals support may spend the
          inscription by accident. xverse, unisat, leather and similar wallets show it safely.
        </p>
      )}
      {plan && (
        <dl className="kv kv--wide small">
          <dt>network fee</dt>
          <dd>
            {coins(chain, plan.revealFee)}
            {usd(plan.revealFee, perCoin)}
          </dd>
          <dt>kept by you</dt>
          <dd>{coins(chain, plan.amount - plan.revealFee)}, sent with your inscription</dd>
          <dt>you send</dt>
          <dd>
            <strong>{coins(chain, plan.amount)}</strong>
            {usd(plan.amount, perCoin)}, plus your wallet's own sending fee. no fees added by {BRAND}.
          </dd>
        </dl>
      )}
      <label className="check">
        <input type="checkbox" checked={publicOk} onChange={(e) => setPublicOk(e.target.checked)} />
        <span>i understand anyone can see this file, and nobody can ever delete it. not even {BRAND}.</span>
      </label>
      <label className="check">
        <input type="checkbox" checked={rightsOk} onChange={(e) => setRightsOk(e.target.checked)} />
        <span>i have the right to publish this file, and it contains nothing illegal or private about others.</span>
      </label>
      <button className="btn btn--solid option-cta" onClick={start} disabled={working || !confirmed}>
        continue to payment
      </button>
      <button className="link small" onClick={() => setOpen(false)}>
        cancel
      </button>
    </div>
  );
}

const contentTypeOf = (facts: FileFacts) => {
  const t = facts.mimeType || 'application/octet-stream';
  return t.startsWith('text/') && !/charset=/i.test(t) ? `${t};charset=utf-8` : t;
};

const alreadyBroadcast = (msg: string) => /already in block chain|txn-already-in-mempool|txn-already-known/i.test(msg);

type Phase =
  | { kind: 'waiting'; received: bigint }
  | { kind: 'revealing' }
  | { kind: 'refund' }
  | { kind: 'refunding' }
  | { kind: 'refunded'; txid: string };

const POLL_MS = 8_000;

/**
 * Step two: the visitor pays the one-time address from any wallet; the page
 * watches for the payment, then writes the file into the chain with the
 * reveal. Works the same when resumed later from this browser or a backup.
 */
export function PayAndReveal({
  job,
  wallet: chosen,
  perCoin,
  onBusy,
  onDone,
  onError,
  onClose,
}: {
  job: Job;
  wallet?: CoinWallet | null;
  perCoin?: number;
  onBusy: (busy: boolean) => void;
  onDone: (r: Inscribed) => void;
  onError: (msg: string) => void;
  onClose: () => void;
}) {
  const chain = job.chain;
  const info = CHAINS[chain];
  const plan = useMemo(() => planFromJob(job), [job]);
  const [phase, setPhase] = useState<Phase>({ kind: 'waiting', received: 0n });
  const [utxos, setUtxos] = useState<Utxo[]>([]);
  const [paying, setPaying] = useState<string | null>(null);
  const [copied, setCopied] = useState<string | null>(null);
  const wallets = useMemo(() => {
    const found = findCoinWallets(chain);
    return chosen ? [chosen, ...found.filter((w) => w.id !== chosen.id)] : found;
  }, [chain, chosen]);
  const busy = useRef(false);

  useEffect(() => {
    onBusy(true);
    return () => onBusy(false);
  }, [onBusy]);

  const finish = (revealTxid: string, paid: bigint) => {
    removeJob(job.address);
    onDone({
      chain,
      name: job.name,
      sha256: job.sha256,
      contentType: job.contentType,
      size: plan.body.length,
      destination: job.destination,
      revealTxid,
      paid: paid.toString(),
    });
  };

  // Watch the address. Once enough has arrived, reveal; a reveal broadcast
  // earlier (same inputs, same txid) is recognised instead of sent twice.
  // Watching continues through 'revealing', so changing to it does not cancel the reveal in flight.
  const watching = phase.kind === 'waiting' || phase.kind === 'revealing';
  useEffect(() => {
    if (!watching) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout>;
    const tick = async () => {
      if (busy.current) return;
      busy.current = true;
      try {
        if (job.reveal && (await isKnown(chain, job.reveal))) {
          if (!cancelled) finish(job.reveal, BigInt(job.amount));
          return;
        }
        const found = await paymentsTo(chain, job.address);
        if (cancelled) return;
        setUtxos(found);
        const received = found.reduce((n, u) => n + u.value, 0n);
        if (received === 0n) {
          setPhase({ kind: 'waiting', received });
          return;
        }
        let reveal;
        try {
          reveal = buildReveal(plan, found);
        } catch (err) {
          if (/underpaid/.test((err as Error).message)) {
            setPhase({ kind: 'waiting', received });
            return;
          }
          throw err;
        }
        setPhase({ kind: 'revealing' });
        saveJob({ ...job, reveal: reveal.txid });
        await broadcast(chain, reveal.hex).catch((err: Error) => {
          // Sent before, from this page or another tab: same inputs, same txid.
          if (!alreadyBroadcast(err.message)) throw err;
        });
        if (!cancelled) finish(reveal.txid, received);
      } catch (err) {
        if (!cancelled) {
          setPhase({ kind: 'waiting', received: 0n });
          onError(`${(err as Error).message}. ${BRAND} keeps trying; your payment is safe at the inscription address.`);
        }
      } finally {
        busy.current = false;
        if (!cancelled) timer = setTimeout(tick, POLL_MS);
      }
    };
    tick();
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [watching, job, plan, chain]);

  const pay = async (w: CoinWallet) => {
    const received = phase.kind === 'waiting' ? phase.received : 0n;
    const missing = plan.amount - received;
    if (missing <= 0n) return;
    setPaying(w.name);
    try {
      await w.send(job.address, missing);
    } catch (err) {
      onError(declinedInWallet(err) ? 'you declined in your wallet. nothing was paid.' : `${w.name}: ${(err as Error).message}`);
    } finally {
      setPaying(null);
    }
  };

  const copy = async (label: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(label);
      setTimeout(() => setCopied(null), 2000);
    } catch {
      // Clipboard blocked: the text is shown in full.
    }
  };

  const backup = () =>
    downloadBytes(new TextEncoder().encode(backupJson(job)), backupFilename(job), 'application/json');

  const refund = async () => {
    setPhase({ kind: 'refunding' });
    try {
      const found = await paymentsTo(chain, job.address);
      const tx = buildRefund(plan, found, job.destination, await liveFeeRate(chain));
      await broadcast(chain, tx.hex);
      removeJob(job.address);
      setPhase({ kind: 'refunded', txid: tx.txid });
    } catch (err) {
      setPhase({ kind: 'refund' });
      onError(`could not send it back: ${(err as Error).message}`);
    }
  };

  if (phase.kind === 'revealing') {
    return (
      <p className="status" role="status">
        <Spinner /> payment received. writing your file into {info.name}…
      </p>
    );
  }
  if (phase.kind === 'refunded') {
    return (
      <div className="confirm">
        <p>
          [x] sent back to your address.{' '}
          <a href={info.txUrl(phase.txid)} target="_blank" rel="noreferrer">
            see the transaction
          </a>
        </p>
        <button className="link small" onClick={onClose}>
          close
        </button>
      </div>
    );
  }
  if (phase.kind === 'refund' || phase.kind === 'refunding') {
    const total = utxos.reduce((n, u) => n + u.value, 0n);
    return (
      <div className="confirm">
        <p className="small">
          {total > 0n ? (
            <>
              send the {coins(chain, total)} at the inscription address back to <span className="addr">{job.destination}</span>,
              minus the network fee? nothing gets inscribed.
            </>
          ) : (
            <>nothing has arrived at the inscription address. stop here?</>
          )}
        </p>
        {total > 0n ? (
          <button className="btn btn--solid option-cta" onClick={refund} disabled={phase.kind === 'refunding'}>
            {phase.kind === 'refunding' ? 'sending it back…' : 'send it back'}
          </button>
        ) : (
          <button
            className="btn btn--solid option-cta"
            onClick={() => {
              removeJob(job.address);
              onClose();
            }}
          >
            stop
          </button>
        )}
        <button className="link small" onClick={() => setPhase({ kind: 'waiting', received: total })}>
          keep going instead
        </button>
      </div>
    );
  }

  const received = phase.received;
  const missing = plan.amount - received;
  const uri = `${chain}:${job.address}?amount=${formatCoins(missing)}`;
  return (
    <div className="confirm pay">
      <p className="price-line">
        {received > 0n ? (
          <>
            <strong>{coins(chain, received)}</strong> arrived. send the remaining <strong>{coins(chain, missing)}</strong>{' '}
            to the same address.
          </>
        ) : (
          <>
            send exactly <strong>{coins(chain, missing)}</strong>
            {usd(missing, perCoin)} to this one-time address, from any {info.name} wallet:
          </>
        )}
      </p>
      <div className="pay-box">
        <Qr text={uri} />
        <div className="pay-fields">
          <p className="addr" aria-label="inscription address">
            {job.address}
          </p>
          <p className="done-actions done-actions--tight">
            <button className="btn" onClick={() => copy('address', job.address)}>
              {copied === 'address' ? 'copied' : 'copy address'}
            </button>
            <button className="btn" onClick={() => copy('amount', formatCoins(missing))}>
              {copied === 'amount' ? 'copied' : 'copy amount'}
            </button>
          </p>
        </div>
      </div>
      {wallets.length > 0 &&
        (paying ? (
          <p className="status" role="status">
            <Spinner /> approve the payment in {paying}…
          </p>
        ) : (
          wallets.map((w) => (
            <button key={w.id} className="btn btn--solid option-cta" onClick={() => pay(w)}>
              pay with {w.name.toLowerCase()}
            </button>
          ))
        ))}
      <p className="status small" role="status">
        <Spinner /> waiting for your payment. it shows up here within a minute of sending.
      </p>
      <p className="small dim">
        keep this page open until it's done. it's saved in this browser too, and you can{' '}
        <button className="link" onClick={backup}>
          save a backup file
        </button>{' '}
        to finish later or get your {info.symbol} back.
      </p>
      <button className="link small" onClick={() => setPhase({ kind: 'refund' })}>
        cancel
      </button>
    </div>
  );
}

/** A QR code drawn as SVG squares: no image URL, no markup from strings. */
function Qr({ text }: { text: string }) {
  const { data, size } = useMemo(() => qrEncode(text, { ecc: 'M', border: 2 }), [text]);
  const rects: string[] = [];
  data.forEach((row, y) =>
    row.forEach((on, x) => {
      if (on) rects.push(`M${x} ${y}h1v1h-1z`);
    }),
  );
  return (
    <svg className="qr" viewBox={`0 0 ${size} ${size}`} role="img" aria-label="qr code of the payment">
      <rect width={size} height={size} className="qr-bg" />
      <path d={rects.join('')} className="qr-fg" />
    </svg>
  );
}

type Check = 'checking' | 'match' | 'mismatch' | 'later';

/** Done: the file is in the chain. Read it back from the network to prove it. */
export function InscribedDone({ r, onAgain }: { r: Inscribed; onAgain: () => void }) {
  const info = CHAINS[r.chain];
  const id = inscriptionId(r.revealTxid);
  const [check, setCheck] = useState<Check>('checking');
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    let cancelled = false;
    const attempt = async (n: number): Promise<void> => {
      try {
        const found = readInscription(await fetchTxHex(r.chain, r.revealTxid));
        if (cancelled) return;
        const ok = !!found && hex.encode(sha256(found.body)) === r.sha256;
        setCheck(ok ? 'match' : 'mismatch');
      } catch {
        if (cancelled) return;
        if (n >= 5) setCheck('later');
        else setTimeout(() => attempt(n + 1), 3_000 * (n + 1));
      }
    };
    attempt(0);
    return () => {
      cancelled = true;
    };
  }, [r]);

  const receipt = () => {
    const json = JSON.stringify(
      {
        app: BRAND,
        network: info.name,
        file: { name: r.name, sha256: r.sha256, size: r.size, contentType: r.contentType },
        inscription: id,
        revealTransaction: r.revealTxid,
        heldBy: r.destination,
        paid: `${formatCoins(BigInt(r.paid))} ${info.symbol}`,
        view: info.inscriptionUrl(id),
        createdAt: new Date().toISOString(),
      },
      null,
      2,
    );
    downloadBytes(new TextEncoder().encode(json), `${r.name}.perm.json`, 'application/json');
  };

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(id);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // Shown in full to copy by hand.
    }
  };

  return (
    <section className="done" aria-live="polite">
      <pre className="done-box" aria-hidden>
        {'+---------------------------------+\n|  done. your file is inscribed.  |\n+---------------------------------+'}
      </pre>
      <h2 className="h2">
        {r.name} is written into {info.name}, forever.
      </h2>
      <p className="dim">this is its inscription id. anyone can look it up, today and in a hundred years.</p>
      <p className="permalink">{id}</p>
      <div className="done-actions done-actions--tight">
        <button className="btn" onClick={copy}>
          {copied ? 'copied' : 'copy id'}
        </button>
        <a className="btn" href={`/i/${encodeURIComponent(id)}`}>
          view on {BRAND}
        </a>
        <a className="btn" href={info.inscriptionUrl(id)} target="_blank" rel="noreferrer">
          explorer
        </a>
        <a className="btn" href={info.txUrl(r.revealTxid)} target="_blank" rel="noreferrer">
          transaction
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
                <Spinner /> reading your file back from the {info.name} network…
              </>
            )}
            {check === 'match' && <>[x] the network holds your file, byte for byte.</>}
            {check === 'mismatch' && <>! the network's copy does not match your file. please contact us with the id above.</>}
            {check === 'later' && <>the transaction is still spreading through the network. the id works within minutes.</>}
          </span>
        </li>
        <li>
          <span className="how-n">02</span>
          <span>
            it settles into the next {info.name} blocks{r.chain === 'bitcoin' ? ', usually within an hour' : ', usually within minutes'}.
            nothing else to do.
          </span>
        </li>
        <li>
          <span className="how-n">03</span>
          <span>
            the inscription lives at <span className="addr">{r.destination}</span>. keep it in a wallet that shows
            ordinals, so it is never spent by accident.
          </span>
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

/** Unfinished inscriptions, from this browser or a backup file. */
export function ResumeJob({
  job,
  onBusy,
  onDone,
  onError,
  onClose,
}: {
  job: Job;
  onBusy: (busy: boolean) => void;
  onDone: (r: Inscribed) => void;
  onError: (msg: string) => void;
  onClose: () => void;
}) {
  const info = CHAINS[job.chain];
  return (
    <section className="file resume" aria-label="unfinished inscription">
      <div className="file-info">
        <p className="file-name">
          finish inscribing {job.name} on {info.name}
        </p>
        <p className="dim small">
          started {new Date(job.createdAt).toLocaleString()} · fingerprint {job.sha256.slice(0, 12)}…
        </p>
        <PayAndReveal job={job} onBusy={onBusy} onDone={onDone} onError={onError} onClose={onClose} />
      </div>
    </section>
  );
}
