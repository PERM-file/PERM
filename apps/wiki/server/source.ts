import { open } from 'node:fs/promises';

/** Random access to one large file, on disk or on a web server. */
export interface Source {
  size: number;
  read(offset: number, length: number): Promise<Buffer>;
}

const TRIES = 3;
const TIMEOUT_MS = 20_000;
const MAX_PARALLEL = 12;

export async function openSource(location: string): Promise<Source> {
  return /^https?:\/\//.test(location) ? httpSource(location) : fileSource(location);
}

async function fileSource(path: string): Promise<Source> {
  const file = await open(path, 'r');
  const { size } = await file.stat();
  return {
    size,
    async read(offset, length) {
      const out = Buffer.alloc(length);
      const { bytesRead } = await file.read(out, 0, length, offset);
      if (bytesRead !== length) throw new Error(`short read at ${offset}`);
      return out;
    },
  };
}

/** Any server that answers range requests: a storage bucket, or Wikimedia's download server. */
async function httpSource(url: string): Promise<Source> {
  let running = 0;
  const waiting: (() => void)[] = [];
  const slot = async <T>(work: () => Promise<T>): Promise<T> => {
    if (running >= MAX_PARALLEL) await new Promise<void>((go) => waiting.push(go));
    else running++;
    try {
      return await work();
    } finally {
      const next = waiting.shift();
      if (next) next();
      else running--;
    }
  };

  const range = async (from: number, to: number): Promise<{ body: Buffer; size: number }> => {
    for (let attempt = 1; ; attempt++) {
      try {
        const res = await fetch(url, {
          headers: { Range: `bytes=${from}-${to}`, 'User-Agent': 'wiki-reader/1.0' },
          signal: AbortSignal.timeout(TIMEOUT_MS),
        });
        if (res.status !== 206) {
          await res.body?.cancel();
          throw new Error(`the package server answered ${res.status}`);
        }
        const body = Buffer.from(await res.arrayBuffer());
        return { body, size: Number(res.headers.get('content-range')?.split('/')[1]) };
      } catch (err) {
        if (attempt === TRIES) throw err;
        await new Promise((r) => setTimeout(r, 300 * attempt));
      }
    }
  };

  const { size } = await range(0, 0);
  if (!Number.isSafeInteger(size) || size <= 0) throw new Error('the package server did not say how large the file is');
  return {
    size,
    read: (offset, length) =>
      slot(async () => {
        const { body } = await range(offset, offset + length - 1);
        if (body.length !== length) throw new Error(`short read at ${offset}`);
        return body;
      }),
  };
}
