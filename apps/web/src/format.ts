import type { JsonAmount } from './api';

export function formatBytes(n: number): string {
  if (n < 1000) return `${n} B`;
  const units = ['KB', 'MB', 'GB', 'TB'];
  let v = n;
  let i = -1;
  do {
    v /= 1000;
    i++;
  } while (v >= 1000 && i < units.length - 1);
  return `${v.toFixed(v < 10 ? 2 : 1)} ${units[i]}`;
}

export function formatUsd(n: number): string {
  if (n === 0) return 'Free';
  if (n < 0.01) return '< $0.01';
  return n.toLocaleString('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 2 });
}

/** A base-unit amount as a whole-coin figure, e.g. 129,000 sats -> "0.00129 BTC". */
export function formatAmount(a: JsonAmount): string {
  if (a.value === '0') return `0 ${a.symbol}`;
  const v = Number(a.value) / 10 ** a.decimals;
  const digits = v >= 1 ? 4 : Math.min(a.decimals, Math.max(2, 1 - Math.floor(Math.log10(v)) + 3));
  return `${v.toLocaleString('en-US', { maximumFractionDigits: digits })} ${a.symbol}`;
}

export function downloadBytes(bytes: Uint8Array, filename: string, type = 'application/octet-stream') {
  const url = URL.createObjectURL(new Blob([bytes as BlobPart], { type }));
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

export function base64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}
