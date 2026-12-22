import { createSHA256 } from 'hash-wasm';

export interface FileFacts {
  sha256: string;
  sizeBytes: number;
  zeroBytes: number;
  mimeType: string;
  name: string;
}

/**
 * Fingerprint a file on this device, reading it in chunks so even very large
 * files never have to fit in memory. Reports progress from 0 to 1.
 */
export async function hashFile(file: File, onProgress: (share: number) => void): Promise<FileFacts> {
  const hasher = await createSHA256();
  hasher.init();
  const reader = file.stream().getReader();
  let read = 0;
  let zeroBytes = 0;
  let lastReport = 0;

  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    hasher.update(value);
    for (let i = 0; i < value.length; i++) if (value[i] === 0) zeroBytes++;
    read += value.length;
    const now = performance.now();
    if (now - lastReport > 80) {
      onProgress(file.size ? read / file.size : 1);
      lastReport = now;
      // Give the page a moment to draw the progress and stay responsive:
      // chunks can arrive faster than the browser ever gets to paint.
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
  }
  onProgress(1);

  return {
    sha256: hasher.digest('hex'),
    sizeBytes: file.size,
    zeroBytes,
    mimeType: file.type || 'application/octet-stream',
    name: file.name,
  };
}
