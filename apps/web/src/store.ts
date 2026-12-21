import { createSHA256 } from 'hash-wasm';
import { createDataItem, oneTimeKey } from './ans104';
import type { FileFacts } from './hash';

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
  /** The bundler's signed receipt, as it returned it. */
  receipt: unknown;
}

export const permalink = (id: string) => `https://arweave.net/${id}`;
/**
 * Gateways to read the stored copy back from. Turbo's serves its own uploads
 * first; both redirect to a per-item sandbox subdomain, which the CSP allows.
 */
const GATEWAYS = ['https://turbo-gateway.com', 'https://arweave.net'];

export const UPLOAD_URL = 'https://upload.ardrive.io/v1/tx/ethereum';

/**
 * Signs the file as an Arweave data item with a one-time key and posts it
 * straight from the browser to the Turbo bundler, which settles it on Arweave.
 * Tags are public forever: they carry the type and fingerprint, never the name.
 */
export async function storeOnArweave(file: File, facts: FileFacts): Promise<StoredFile> {
  const data = new Uint8Array(await file.arrayBuffer());
  const item = createDataItem(
    data,
    [
      { name: 'Content-Type', value: facts.mimeType || 'application/octet-stream' },
      { name: 'App-Name', value: 'PERM' },
      { name: 'App-Version', value: '0.1' },
      { name: 'File-SHA-256', value: facts.sha256 },
    ],
    oneTimeKey(),
  );

  const res = await fetch(UPLOAD_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/octet-stream' },
    body: item.bytes as BodyInit,
  });
  const receipt = (await res.json().catch(() => null)) as { id?: string; owner?: string; timestamp?: number } | null;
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
      bundlerReceipt: stored.receipt,
      howToVerify: `download ${permalink(stored.id)} and check that its SHA-256 equals ${stored.sha256}`,
    },
    null,
    2,
  );
}
