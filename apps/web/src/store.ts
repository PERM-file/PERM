import { createSHA256 } from 'hash-wasm';
import { createDataItem, oneTimeKey, type DataItem } from './ans104';
import type { FileFacts } from './hash';
import { X402_UPLOAD_URL, formatUsdc } from './x402';

/** A file stored on Arweave through the Turbo bundler. */
export interface StoredFile {
  /** Arweave data item id: the file's permanent address. */
  id: string;
  /** Address that signed the upload: a one-time key made in the browser. */
  signer: string;
  sha256: string;
  sizeBytes: number;
  mimeType: string;
  name: string;
  storedAt: string;
  /** For a paid upload: the USDC amount and, once settled, its Base transaction. */
  paid?: { usdc: string; tx?: string };
  /** The bundler's signed receipt, as it returned it. */
  receipt: unknown;
}

export const permalink = (id: string) => `https://arweave.net/${id}`;
/**
 * Gateways to read the stored copy back from. Turbo's serves its own uploads
 * first; both redirect to a per-item sandbox subdomain, which the CSP allows.
 */
const GATEWAYS = ['https://turbo-gateway.com', 'https://arweave.net'];

export const FREE_UPLOAD_URL = 'https://upload.ardrive.io/v1/tx/ethereum';

/** Items up to this size are stored free by Turbo; larger ones are paid in USDC. */
export const FREE_ITEM_BYTES = 107_520;

/**
 * Signs the file as an Arweave data item with a one-time key. Tags are public
 * forever: they carry the type and fingerprint, never the name.
 */
export async function prepareItem(file: File, facts: FileFacts): Promise<DataItem> {
  const data = new Uint8Array(await file.arrayBuffer());
  return createDataItem(
    data,
    [
      { name: 'Content-Type', value: facts.mimeType || 'application/octet-stream' },
      { name: 'App-Name', value: 'PERM' },
      { name: 'App-Version', value: '0.1' },
      { name: 'File-SHA-256', value: facts.sha256 },
    ],
    oneTimeKey(),
  );
}

export const isFree = (item: DataItem) => item.bytes.length <= FREE_ITEM_BYTES;

interface TurboReceipt {
  id?: string;
  owner?: string;
  timestamp?: number;
  x402Payment?: { transactionHash?: string; txHash?: string };
}

/**
 * Posts the signed item straight from the browser to the Turbo bundler, which
 * settles it on Arweave. A paid item carries the visitor's signed USDC payment.
 */
export async function uploadItem(
  item: DataItem,
  facts: FileFacts,
  payment?: { header: string; amount: string },
): Promise<StoredFile> {
  const headers: Record<string, string> = { 'Content-Type': 'application/octet-stream' };
  if (payment) headers['X-PAYMENT'] = payment.header;
  const res = await fetch(payment ? X402_UPLOAD_URL : FREE_UPLOAD_URL, {
    method: 'POST',
    headers,
    body: item.bytes as BodyInit,
  });
  const receipt = (await res.json().catch(() => null)) as TurboReceipt | null;
  if (!res.ok) throw new Error(`the storage network answered ${res.status}`);
  if (receipt?.id !== item.id) throw new Error('the storage network returned an unexpected receipt');

  return {
    id: item.id,
    signer: receipt.owner ?? '',
    sha256: facts.sha256,
    sizeBytes: facts.sizeBytes,
    mimeType: facts.mimeType,
    name: facts.name,
    storedAt: new Date(receipt.timestamp ?? Date.now()).toISOString(),
    paid: payment
      ? { usdc: formatUsdc(payment.amount), tx: receipt.x402Payment?.transactionHash ?? receipt.x402Payment?.txHash }
      : undefined,
    receipt,
  };
}

/**
 * Downloads the stored copy from the gateway and compares its SHA-256 with the
 * original's: proof that what is on Arweave is exactly the user's file.
 */
export async function verifyStored(stored: StoredFile, attempts = 6): Promise<boolean> {
  for (let i = 0; i < attempts; i++) {
    for (const gateway of GATEWAYS) {
      try {
        const res = await fetch(`${gateway}/${stored.id}`, { cache: 'no-store' });
        if (!res.ok) continue;
        const hasher = await createSHA256();
        hasher.init();
        hasher.update(new Uint8Array(await res.arrayBuffer()));
        return hasher.digest('hex') === stored.sha256;
      } catch {
        // Not served by this gateway yet: try the next one.
      }
    }
    await new Promise((r) => setTimeout(r, 2000 * (i + 1)));
  }
  throw new Error('the stored copy is not reachable yet');
}

/** A receipt the user keeps: everything needed to find and check the file later. */
export function receiptJson(stored: StoredFile): string {
  return JSON.stringify(
    {
      service: 'PERM',
      network: 'arweave',
      id: stored.id,
      link: permalink(stored.id),
      sha256: stored.sha256,
      sizeBytes: stored.sizeBytes,
      mimeType: stored.mimeType,
      fileName: stored.name,
      storedAt: stored.storedAt,
      signer: stored.signer,
      payment: stored.paid ? { network: 'base', asset: 'USDC', amount: stored.paid.usdc, transaction: stored.paid.tx } : 'free tier',
      bundlerReceipt: stored.receipt,
      howToVerify: `download ${permalink(stored.id)} and check that its SHA-256 equals ${stored.sha256}`,
    },
    null,
    2,
  );
}
