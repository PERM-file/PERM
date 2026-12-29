import { base64 } from '@scure/base';
import { CHAINS, planInscription, secretFromHex, secretHex, type Chain, type Plan } from '@perm/inscribe';

/**
 * An inscription in progress. Between paying and the reveal, the one-time key
 * is the only way to finish or to get the money back, so it is kept in this
 * browser and offered as a backup file. Neither ever leaves the device.
 */
export interface Job {
  v: 1;
  chain: Chain;
  name: string;
  sha256: string;
  contentType: string;
  /** The file, base64: the reveal carries it, so finishing needs it. */
  body: string;
  destination: string;
  /** Where money goes back to. Empty until somebody says so; left out in old jobs: to the destination. */
  refund?: string;
  /** The payment out of the visitor's pocket, if that is how it was paid. */
  pocketTx?: { txid: string; hex: string };
  feeRate: number;
  /** One-time key, hex. */
  secret: string;
  /** Commit address: what the visitor pays. */
  address: string;
  /** Amount asked for, in sats or litoshis. */
  amount: string;
  createdAt: string;
  /** Reveal txid, once broadcast. */
  reveal?: string;
}

const KEY = 'perm.inscriptions.v1';

export function jobFromPlan(plan: Plan, file: { name: string; sha256: string }): Job {
  return {
    v: 1,
    chain: plan.chain,
    name: file.name,
    sha256: file.sha256,
    contentType: plan.contentType,
    body: base64.encode(plan.body),
    destination: plan.destination,
    refund: plan.refund,
    feeRate: plan.feeRate,
    secret: secretHex(plan),
    address: plan.address,
    amount: plan.amount.toString(),
    createdAt: new Date().toISOString(),
  };
}

/** Rebuild the plan, and refuse a job whose key does not lead to its address. */
export function planFromJob(job: Job): Plan {
  const plan = planInscription(job.chain, {
    contentType: job.contentType,
    body: base64.decode(job.body),
    destination: job.destination,
    refund: job.refund,
    feeRate: job.feeRate,
    secret: secretFromHex(job.secret),
  });
  if (plan.address !== job.address) throw new Error('this backup is damaged: its key does not match its address');
  return plan;
}

function read(): Job[] {
  try {
    const list = JSON.parse(localStorage.getItem(KEY) ?? '[]');
    return Array.isArray(list) ? list.filter(isJob) : [];
  } catch {
    return [];
  }
}

function write(list: Job[]): boolean {
  try {
    if (list.length) localStorage.setItem(KEY, JSON.stringify(list));
    else localStorage.removeItem(KEY);
    return true;
  } catch {
    // Storage full or blocked: the backup file is then the only copy.
    return false;
  }
}

export const loadJobs = read;

/** Save or update a job. False when the browser would not keep it. */
export function saveJob(job: Job): boolean {
  return write([...read().filter((j) => j.address !== job.address), job]);
}

export function removeJob(address: string) {
  write(read().filter((j) => j.address !== address));
}

export const backupFilename = (job: Job) => `${job.name}.perm-${job.chain}-backup.json`;

export const backupJson = (job: Job) =>
  JSON.stringify(
    {
      ...job,
      note: `PERM inscription backup. Open ${location.origin} and choose "finish an inscription" to complete it or get your ${CHAINS[job.chain].symbol} back. The key inside can spend what was sent to ${job.address}: keep this file private until it is done.`,
    },
    null,
    2,
  );

export function parseBackup(text: string): Job {
  let job: unknown;
  try {
    job = JSON.parse(text);
  } catch {
    throw new Error('this is not a PERM backup file.');
  }
  if (!isJob(job)) throw new Error('this is not a PERM backup file.');
  planFromJob(job);
  return job;
}

function isJob(x: unknown): x is Job {
  const j = x as Partial<Job>;
  return (
    !!j &&
    j.v === 1 &&
    (j.chain === 'bitcoin' || j.chain === 'litecoin') &&
    typeof j.name === 'string' &&
    typeof j.sha256 === 'string' &&
    typeof j.contentType === 'string' &&
    typeof j.body === 'string' &&
    typeof j.destination === 'string' &&
    (j.refund === undefined || typeof j.refund === 'string') &&
    typeof j.feeRate === 'number' &&
    typeof j.secret === 'string' &&
    /^[0-9a-f]{64}$/.test(j.secret) &&
    typeof j.address === 'string' &&
    typeof j.amount === 'string' &&
    /^[0-9]+$/.test(j.amount)
  );
}
