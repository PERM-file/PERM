import { wikiPath } from '../../shared/format';
import { api, type Hit } from './api';
import { $, $$, esc, heading, main, stillHere, TAP } from './dom';
import { about, cardFace, choiceBar, choose, chooseAll, chosen, dropPermanent, feeOf, isPermanent, knownArticle, measure, topics } from './state';

/**
 * Articles as cards: by topic, or found by search over the whole edition.
 * `onlyOpen` is for choosing what to PERM; otherwise a card opens the article.
 */
export function gallery(el: HTMLElement, topic: string | undefined, choosing: boolean) {
  const here = stillHere();
  let current = topic ?? topics[0]!.slug;
  let found: Hit[] | null = null;
  let timer = 0;
  el.innerHTML = `<div class="find"><input type="search" autocomplete="off" placeholder="lion, london, jazz…" aria-label="search all articles"></div><div class="chips" role="group" aria-label="topics">${topics.map((t) => `<button data-topic="${t.slug}">${t.name}</button>`).join('')}</div>${choosing ? '<p class="small all-line"><button class="link" data-all></button></p>' : ''}<div class="cards"></div>${choosing ? '<div class="pick" role="status"></div>' : ''}`;
  const input = $<HTMLInputElement>('input', el);
  const cards = $('.cards', el);
  const pick = $('.pick', el);

  const ofTopic = () => topics.find((t) => t.slug === current)!.articles.filter((a) => !isPermanent(a.page));

  const sync = () => {
    for (const c of $$('button[data-page]', cards)) {
      const page = c.dataset.page!;
      const on = chosen.has(page);
      const bytes = chosen.get(page)?.size ?? knownArticle(page)?.size;
      c.setAttribute('aria-pressed', String(on));
      $('.state', c).textContent = on ? '[x] chosen' : `[ ] choose${bytes ? `, ${about(feeOf([bytes]))}` : ''}`;
    }
    const all = $('[data-all]', el);
    if (all) {
      const open = found ? [] : ofTopic();
      all.hidden = !open.length;
      all.textContent = `choose all ${open.length} open articles of this topic, ${about(feeOf(open.map((a) => a.size)))}`;
    }
    if (pick) pick.innerHTML = choiceBar(`${TAP} the articles you like. nothing chosen yet.`);
  };

  const card = (a: { page: string; title: string; lead: string; image: string | null }) => {
    const kept = isPermanent(a.page);
    if (choosing && !kept) return `<button data-page="${esc(a.page)}">${cardFace(a)}<span class="state small"></span></button>`;
    return `<a href="${esc(wikiPath(a.page))}" data-page="${esc(a.page)}">${cardFace(a)}<span class="state small">${kept ? '[x] permanent' : '[ ] not permanent yet'}</span></a>`;
  };

  const draw = () => {
    for (const b of $$('.chips button', el)) b.setAttribute('aria-pressed', String(!found && b.dataset.topic === current));
    const list = found
      ? found.map((h) => knownArticle(h.page) ?? { ...h, lead: h.via ? `also known as ${h.via}` : '', image: null })
      : topics.find((t) => t.slug === current)!.articles;
    cards.innerHTML = list.map(card).join('') || '<p class="dim">no article starts with these words. try the exact name, or a topic above.</p>';
    sync();
    if (found) for (const h of found) if (!knownArticle(h.page)) void fill(h.page);
  };

  /** Search results come as names only: add picture and first words. */
  const fill = async (page: string) => {
    const facts = await api.facts(page).catch(() => null);
    const c = $$('[data-page]', cards).find((x) => x.dataset.page === page);
    if (!facts || !c || !here()) return;
    const state = $('.state', c);
    c.innerHTML = cardFace(facts);
    c.append(state);
  };

  input.oninput = () => {
    clearTimeout(timer);
    timer = window.setTimeout(async () => {
      const q = input.value.trim();
      const hits = q ? await api.search(q).catch(() => []) : null;
      if (!here() || input.value.trim() !== q) return;
      found = hits;
      draw();
    }, 200);
  };
  $('.chips', el).onclick = (e) => {
    const slug = (e.target as HTMLElement).dataset.topic;
    if (!slug) return;
    current = slug;
    found = null;
    input.value = '';
    draw();
  };
  if (choosing) {
    $('[data-all]', el).onclick = () => {
      chooseAll(ofTopic().map((a) => a.page));
      sync();
    };
    cards.onclick = async (e) => {
      const page = (e.target as Element).closest<HTMLElement>('button[data-page]')?.dataset.page;
      if (!page) return;
      choose(page);
      sync();
      await measure().catch(() => {});
      if (here()) sync();
    };
    pick.onclick = (e) => {
      if ((e.target as HTMLElement).dataset.do !== 'clear') return;
      chosen.clear();
      sync();
    };
  }
  draw();
}

export function showBrowse(slug?: string) {
  dropPermanent();
  const topic = topics.find((t) => t.slug === slug)?.slug;
  main.innerHTML = `${heading('find something you love', 'search every article of the english wikipedia, or start with a topic. <button class="link" data-random>surprise me</button>')}<div id="gallery"></div>`;
  gallery($('#gallery'), topic, false);
}
