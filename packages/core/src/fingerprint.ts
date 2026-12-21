import { countZeroBytes, sha256Hex } from './bytes.js';
import type { FileFacts } from './routes/types.js';

/**
 * A file's fingerprint: everything Inscribe needs to price and prove a file,
 * computed locally. The file's bytes never leave the user's device for this.
 */
export interface Fingerprint extends FileFacts {
  /** Canonical ID: lowercase hex SHA-256 of the exact bytes. */
  sha256: string;
  name?: string;
}

export async function fingerprint(
  bytes: Uint8Array,
  meta: { name?: string; mimeType?: string } = {},
): Promise<Fingerprint> {
  return {
    sha256: await sha256Hex(bytes),
    sizeBytes: bytes.length,
    zeroBytes: countZeroBytes(bytes),
    mimeType: meta.mimeType || 'application/octet-stream',
    name: meta.name,
  };
}
