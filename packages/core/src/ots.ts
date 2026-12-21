import { concatBytes, sha256 } from './bytes.js';

/**
 * Minimal OpenTimestamps support: build a detached `.ots` proof for a file's
 * SHA-256 from one calendar's response. The proof starts "pending"; users
 * upgrade and verify it with the standard `ots` client or opentimestamps.org.
 *
 * Format (python-opentimestamps, DetachedTimestampFile):
 *   magic | version | file-hash op | file digest | timestamp
 * Our timestamp: append(nonce) -> sha256 -> <calendar's timestamp>.
 * The nonce keeps the calendar from learning the file's hash.
 */

export const OTS_HEADER_MAGIC = Uint8Array.from([
  0x00, 0x4f, 0x70, 0x65, 0x6e, 0x54, 0x69, 0x6d, 0x65, 0x73, 0x74, 0x61, 0x6d, 0x70, 0x73, 0x00,
  0x00, 0x50, 0x72, 0x6f, 0x6f, 0x66, 0x00, 0xbf, 0x89, 0xe2, 0xe8, 0x84, 0xe8, 0x92, 0x94,
]);

export const OTS_MAJOR_VERSION = 0x01;
export const OP_SHA256 = 0x08;
export const OP_APPEND = 0xf0;

export const OTS_CALENDARS = [
  'https://a.pool.opentimestamps.org',
  'https://b.pool.opentimestamps.org',
  'https://a.pool.eternitywall.com',
] as const;

export interface OtsSubmission {
  fileDigest: Uint8Array;
  nonce: Uint8Array;
  /** What gets sent to the calendar: sha256(fileDigest || nonce). */
  commitment: Uint8Array;
}

export async function prepareOtsSubmission(
  fileDigest: Uint8Array,
  nonce: Uint8Array = globalThis.crypto.getRandomValues(new Uint8Array(16)),
): Promise<OtsSubmission> {
  if (fileDigest.length !== 32) throw new Error('Expected a 32-byte SHA-256 digest');
  if (nonce.length === 0 || nonce.length > 252) throw new Error('Nonce must be 1 to 252 bytes');
  return { fileDigest, nonce, commitment: await sha256(concatBytes(fileDigest, nonce)) };
}

/** Assemble the `.ots` file from a submission and the calendar's response body. */
export function buildOtsFile(submission: OtsSubmission, calendarTimestamp: Uint8Array): Uint8Array {
  if (calendarTimestamp.length === 0) throw new Error('Empty calendar response');
  return concatBytes(
    OTS_HEADER_MAGIC,
    Uint8Array.of(OTS_MAJOR_VERSION, OP_SHA256),
    submission.fileDigest,
    // Single-byte varuint length is valid up to 127; nonces are 16 bytes.
    Uint8Array.of(OP_APPEND, submission.nonce.length),
    submission.nonce,
    Uint8Array.of(OP_SHA256),
    calendarTimestamp,
  );
}

/** Submit a commitment to the first calendar that answers. */
export async function submitToCalendar(
  commitment: Uint8Array,
  calendars: readonly string[] = OTS_CALENDARS,
  fetchImpl: typeof fetch = fetch,
): Promise<{ calendar: string; timestamp: Uint8Array }> {
  const errors: string[] = [];
  for (const calendar of calendars) {
    try {
      const res = await fetchImpl(`${calendar}/digest`, {
        method: 'POST',
        body: commitment as BodyInit,
        headers: {
          Accept: 'application/vnd.opentimestamps.v1',
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        signal: AbortSignal.timeout(10_000),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return { calendar, timestamp: new Uint8Array(await res.arrayBuffer()) };
    } catch (err) {
      errors.push(`${calendar}: ${(err as Error).message}`);
    }
  }
  throw new Error(`No calendar accepted the fingerprint (${errors.join('; ')})`);
}
