/**
 * Whose dashboard this is. A connected wallet is only an address remembered in
 * this browser: connecting asks for no signature and gives no access to money.
 * Kept free of the wallet and transaction code, so that every page can show it.
 */

export interface Account {
  kind: 'solana' | 'litecoin';
  /** The wallet's name. Empty for an address that was typed in. */
  name: string;
  address: string;
  /** Typed in, not shared by a wallet: fine to look at, never suggested as a receiver. */
  viewing?: boolean;
}

/** What the header shows. Somebody with a pocket has something to see without connecting anything. */
export type Shown = Account | { kind: 'pocket'; name: string; address: string };

export const POCKET_STORE = 'perm.pocket.v1';
const STORE = 'perm.account.v1';
const CHANGED = 'perm:account';

const read = (key: string): Record<string, unknown> | null => {
  try {
    const x = JSON.parse(localStorage.getItem(key) ?? 'null') as unknown;
    return x && typeof x === 'object' ? (x as Record<string, unknown>) : null;
  } catch {
    return null;
  }
};

export function loadAccount(): Account | null {
  const a = read(STORE);
  if (!a || (a.kind !== 'solana' && a.kind !== 'litecoin') || typeof a.address !== 'string' || !/^[0-9A-Za-z]{25,90}$/.test(a.address)) return null;
  return { kind: a.kind, name: typeof a.name === 'string' ? a.name.slice(0, 40) : '', address: a.address, ...(a.viewing === true ? { viewing: true } : {}) };
}

export function shownAccount(): Shown | null {
  const account = loadAccount();
  if (account) return account;
  const p = read(POCKET_STORE);
  return p?.backedUp === true && typeof p.address === 'string' ? { kind: 'pocket', name: typeof p.wallet === 'string' ? p.wallet : '', address: p.address } : null;
}

/**
 * The address the profile picture is made from: the one of the connected
 * wallet, on every PERM site. Opening the pocket does not change it, because a
 * pocket belongs to the wallet that opened it. A pocket with a backup file
 * stands for itself. Null for an older pocket that does not know its wallet's
 * address, until that wallet is connected again.
 */
export function pictureAddress(): string | null {
  const account = loadAccount();
  if (account) return account.address;
  const p = read(POCKET_STORE);
  if (p?.backedUp !== true || typeof p.address !== 'string') return null;
  if (typeof p.account === 'string' && p.account) return p.account;
  return p.wallet ? null : p.address;
}

/** False when the browser would not keep it. */
export function saveAccount(a: Account): boolean {
  try {
    localStorage.setItem(STORE, JSON.stringify(a));
  } catch {
    return false;
  }
  announce();
  return true;
}

export function forgetAccount() {
  localStorage.removeItem(STORE);
  announce();
}

/** Tells this page that the account or the pocket changed. */
export function announce() {
  if (typeof window !== 'undefined') window.dispatchEvent(new Event(CHANGED));
}

/** Calls back after every change, also from another tab. Returns a function that stops it. */
export function watchAccount(tell: () => void): () => void {
  const other = (e: StorageEvent) => {
    if (e.key === null || e.key === STORE || e.key === POCKET_STORE) tell();
  };
  window.addEventListener(CHANGED, tell);
  window.addEventListener('storage', other);
  return () => {
    window.removeEventListener(CHANGED, tell);
    window.removeEventListener('storage', other);
  };
}

export const shortAddress = (address: string) => (address.length > 14 ? `${address.slice(0, address.startsWith('ltc1') ? 7 : 4)}…${address.slice(-4)}` : address);
