import { wikiPath } from '../../shared/format';
import { api, imageUrl, type Hit } from './api';
import { $, esc } from './dom';
import { go } from './router';
import { isPermanent, knownArticle } from './state';

/** A search field with suggestions under it, over every article of the edition. */
export function bindSearch(box: HTMLElement) {
  const input = $<HTMLInputElement>('input', box);
  const list = document.createElement('ul');
  list.className = 'hits';
  list.hidden = true;
  box.append(list);
  let hits: Hit[] = [];
  let current = -1;
  let timer = 0;
  let asked: AbortController | null = null;

  const row = (h: Hit) => {
    const image = knownArticle(h.page)?.image;
    return `<li><a href="${esc(wikiPath(h.page))}">${image ? `<img alt="" src="${esc(imageUrl(image))}">` : '<i></i>'}<p><strong>${esc(h.title)}</strong>${h.via ? ` <span class="dim small">from "${esc(h.via)}"</span>` : ''}</p><span class="dim small">${isPermanent(h.page) ? '[x] permanent' : ''}</span></a></li>`;
  };
  const close = () => {
    list.hidden = true;
    clearTimeout(timer);
    asked?.abort();
  };
  const look = async () => {
    const q = input.value.trim();
    asked?.abort();
    if (!q) return close();
    asked = new AbortController();
    try {
      hits = await api.search(q, asked.signal);
    } catch (err) {
      if (input.value.trim() !== q || asked.signal.aborted) return;
      hits = [];
      list.innerHTML = `<li class="hits-note">${esc((err as Error).message)}</li>`;
      list.hidden = false;
      return;
    }
    if (input.value.trim() !== q || document.activeElement !== input) return;
    current = -1;
    list.innerHTML = hits.map(row).join('') || '<li class="hits-note">no article starts with these words. try the exact name.</li>';
    list.hidden = false;
  };
  const open = async () => {
    const q = input.value.trim();
    if (!q) return;
    let hit = hits[Math.max(current, 0)];
    if (list.hidden || !hit) hit = (await api.search(q).catch(() => []))[0];
    if (!hit) return look();
    input.value = '';
    input.blur();
    close();
    go(wikiPath(hit.page));
  };

  input.oninput = () => {
    clearTimeout(timer);
    hits = [];
    timer = window.setTimeout(look, 160);
  };
  input.onfocus = () => input.value.trim() && look();
  input.onkeydown = (e) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      if (!hits.length) return;
      current = (current + (e.key === 'ArrowDown' ? 1 : current < 0 ? 0 : -1) + hits.length) % hits.length;
      [...list.children].forEach((li, i) => li.classList.toggle('cur', i === current));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      void open();
    } else if (e.key === 'Escape') close();
  };
  list.onclick = () => {
    input.value = '';
    close();
  };
  document.addEventListener('pointerdown', (e) => {
    if (!box.contains(e.target as Node)) close();
  });
}
