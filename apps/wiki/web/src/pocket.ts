import { encode as qrEncode } from 'uqr';
import { swapNet, loadPocket, mountPocket, mountPocketCard, POCKET, pocketFile, pocketFileName, type PanelOptions, type PocketNet } from '@perm/inscribe';
import { api } from './api';
import { $, download, heading, main } from './dom';
import { state } from './state';

/** The visitor's pocket on this site. Everything about it is in the shared package; only the network differs. */

export const pocketNet: PocketNet = {
  payments: async (address) => (await api.payments(address)).map((u) => ({ ...u, value: BigInt(u.value) })),
  received: async (address) => (await api.received(address)).map((r) => ({ ...r, value: BigInt(r.value) })),
  feeRate: async () => (await api.conditions()).feeRate,
  broadcast: (txHex) => api.broadcast(txHex),
  known: async (txid) => (await api.confirmed(txid)) !== null,
};

export function qr(text: string) {
  const { data, size } = qrEncode(text, { ecc: 'M', border: 3 });
  const path = data.flatMap((row, y) => row.flatMap((on, x) => (on ? [`M${x} ${y}h1v1h-1z`] : []))).join('');
  return `<svg class="qr" viewBox="0 0 ${size} ${size}" role="img" aria-label="qr code of the payment address"><rect class="qr-bg" width="${size}" height="${size}"/><path class="qr-fg" d="${path}"/></svg>`;
}

const swaps = swapNet();
let stop: (() => void) | null = null;

/** Called with every page change: a pocket that is not shown asks nobody anything. */
export function closePocket() {
  stop?.();
  stop = null;
}

const parts = () => ({ net: pocketNet, qr, ...(state.swap ? { swap: swaps } : {}), usd: (v: bigint) => (state.usd ? (Number(v) / 1e8) * state.usd : null) });

/** What is in it, for the dashboard. */
export function openPocketCard(el: HTMLElement) {
  closePocket();
  stop = mountPocketCard(el, parts());
}

export function openPocket(el: HTMLElement, options: Pick<PanelOptions, 'pay' | 'onlyOpen' | 'onPocket'> = {}) {
  closePocket();
  stop = mountPocket(el, { ...options, ...parts() });
}

export function showPocket() {
  main.innerHTML = `${heading(`my ${POCKET.name}`, 'fill it once with a few dollars, then PERM with one click. you can take everything out at any time.')}<p class="small"><button class="link" data-guide="pocket">how does this work?</button></p><div class="pane" id="pocket"></div>`;
  if (state.payments) return openPocket($('#pocket'));
  const pocket = loadPocket();
  $('#pocket').innerHTML = `<p>this opens together with payments.</p>${pocket ? `<p class="small">there is a ${POCKET.name} in this browser. with its backup file you can use it on perm.cx until then.</p><div class="acts2"><button class="btn" id="save">save the backup file</button></div>` : ''}`;
  if (pocket) $('#save').onclick = () => download(pocketFileName(pocket), new Blob([pocketFile(pocket)], { type: 'application/json' }));
}
