import type { Trouble } from '../../shared/trouble';
import { $, esc } from './dom';

/** What stops an order right now, and since when. */
export interface Stopper {
  trouble: Trouble;
  raw: string;
  since: string;
}

/** What went wrong, where the money is and what to do, with a code that is also in the server's log. */
export function drawStopper(el: HTMLElement, stopper: Stopper | null, money: string, details: () => string) {
  if (!stopper) return void (el.innerHTML = '');
  const { code, what, next } = stopper.trouble;
  const text = `${what}|${money}|${next}`;
  // Not drawn again while it says the same, so that "copied" can be read.
  if (el.dataset.text === text && el.firstChild) return;
  el.dataset.text = text;
  el.innerHTML = `<div class="stopper"><p><strong>! ${esc(what)}</strong></p><dl class="kv"><dt>your money</dt><dd>${esc(money)}</dd><dt>what to do</dt><dd>${esc(next)}</dd><dt>code</dt><dd>${code} <button class="link small" id="details">copy the details</button></dd></dl></div>`;
  $('#details', el).onclick = async () => {
    const button = $('#details', el);
    await navigator.clipboard.writeText(details()).then(
      () => (button.textContent = 'copied. it holds no key.'),
      () => el.append(Object.assign(document.createElement('pre'), { className: 'small addr', textContent: details() })),
    );
  };
}
