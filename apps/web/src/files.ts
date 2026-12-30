import type { Chain } from '@perm/inscribe';

/**
 * Files this browser made permanent. The chain does not know their names, and
 * not every file ends up in a wallet, so the dashboard keeps this list. It
 * never leaves the browser.
 */
export interface SavedFile {
  /** Inscription id or Arweave id. */
  id: string;
  network: Chain | 'arweave';
  name: string;
  contentType: string;
  size: number;
  sha256: string;
  at: string;
  /** Address the inscription was sent to. */
  to?: string;
}

const KEY = 'perm.files.v1';
const MOST = 500;

const isFile = (x: unknown): x is SavedFile => {
  const f = x as Partial<SavedFile> | null;
  return (
    !!f &&
    typeof f.id === 'string' &&
    (f.network === 'bitcoin' || f.network === 'litecoin' || f.network === 'arweave') &&
    typeof f.name === 'string' &&
    typeof f.contentType === 'string' &&
    typeof f.size === 'number' &&
    typeof f.at === 'string'
  );
};

export function savedFiles(): SavedFile[] {
  try {
    const list = JSON.parse(localStorage.getItem(KEY) ?? '[]') as unknown;
    return Array.isArray(list) ? list.filter(isFile) : [];
  } catch {
    return [];
  }
}

/** Newest first. */
export function rememberFile(f: SavedFile) {
  try {
    localStorage.setItem(KEY, JSON.stringify([f, ...savedFiles().filter((x) => x.id !== f.id)].slice(0, MOST)));
  } catch {
    // Only this list misses it: the file itself is permanent.
  }
}

export const forgetFiles = () => localStorage.removeItem(KEY);
