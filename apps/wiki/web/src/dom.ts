export const $ = <T extends HTMLElement = HTMLElement>(selector: string, root: ParentNode = document) =>
  root.querySelector<T>(selector)!;
export const $$ = <T extends HTMLElement = HTMLElement>(selector: string, root: ParentNode = document) => [
  ...root.querySelectorAll<T>(selector),
];

const ENTITIES: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
/** Every value from outside goes through this before it is put into a page. */
export const esc = (s: unknown) => String(s).replace(/[&<>"']/g, (c) => ENTITIES[c]!);

export const num = (n: number) => n.toLocaleString('en-US');
export const plural = (n: number, word: string) => `${num(n)} ${word}${n === 1 ? '' : 's'}`;
export const cut = (s: string, n: number) =>
  esc(s.length > n ? `${s.slice(0, s.lastIndexOf(' ', n)).replace(/[,;:.]$/, '')}…` : s);
export const size = (bytes: number) => (bytes < 1e6 ? `${Math.max(1, Math.round(bytes / 1000))} KB` : `${(bytes / 1e6).toFixed(1)} MB`);

/** "tap" on phones, "click" with a mouse. */
export const TAP = matchMedia('(hover:hover)').matches ? 'click' : 'tap';
export const STAR = '<i class="star" aria-hidden="true"></i>';

export const rule = (label: string, index = '?') =>
  `<div class="rule"><span class="rule-index">${index}</span><span class="rule-label">${label}</span><span class="rule-line" aria-hidden="true">${'-'.repeat(240)}</span></div>`;

export function bar(n: number, all: number, width = 20) {
  const full = n && Math.max(1, Math.floor((n / all) * width));
  return `<span class="bar" aria-hidden="true">[${'#'.repeat(full)}${'.'.repeat(width - full)}]</span>`;
}

export const heading = (text: string, about: string) => `<h1 class="title">${text}</h1><p class="dim">${about}</p>`;

export function download(name: string, file: Blob) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(file);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
}

export const main = $('#main');

/** Goes up with every page change, so late answers for an old page are dropped. */
let visit = 0;
export const newVisit = () => ++visit;
export function stillHere() {
  const mine = visit;
  return () => mine === visit;
}

export function store<T>(key: string, fallback: T): { get(): T; set(value: T): boolean } {
  return {
    get() {
      try {
        return (JSON.parse(localStorage.getItem(key) ?? 'null') as T) ?? fallback;
      } catch {
        return fallback;
      }
    },
    set(value) {
      try {
        localStorage.setItem(key, JSON.stringify(value));
        return true;
      } catch {
        return false;
      }
    },
  };
}
