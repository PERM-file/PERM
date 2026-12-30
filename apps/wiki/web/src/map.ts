import { wikiPath } from '../../shared/format';
import { MAX_ORDER_ARTICLES } from '../../shared/pages';
import { api } from './api';
import { hideCard, placeCard } from './article';
import { $, esc, heading, main, plural, stillHere, TAP } from './dom';
import { choiceBar, choose, chooseAll, chosen, dropPermanent, measure, personLink } from './state';

/** Every article from A to Z: areas, then parts of an area, then the articles. */
export async function showMap(square?: number, part?: number) {
  const here = stillHere();
  dropPermanent();
  const deep = square !== undefined && part !== undefined;
  const about = deep
    ? `each square is one article. ${TAP} a square, or drag across several, to choose articles, then PERM them.`
    : `all of wikipedia from A to Z. ${TAP} a square to look inside, until you see single articles to choose.`;
  main.innerHTML = `${heading('map of all articles', about)}<p class="crumbs small" id="where"></p><div id="map"><p class="status">drawing the map</p></div>`;
  try {
    const top = await api.map();
    if (!here()) return;
    if (square === undefined) return drawAreas(top, (i) => `/map/${i}`, null);
    const area = await api.mapArea(square);
    if (!here()) return;
    const next = top[square + 1]?.from ?? 'the end';
    const crumbs = [`<a href="/map">A to Z</a>`, `<a href="/map/${square}">${esc(top[square]!.from)} to ${esc(next)}</a>`];
    if (part === undefined) {
      $('#where').innerHTML = crumbs.join(' / ');
      return drawAreas(area, (i) => `/map/${square}/${i}`, next);
    }
    const articles = await api.mapArticles(square, part);
    if (!here()) return;
    $('#where').innerHTML = [...crumbs, `${esc(area[part]!.from)} to ${esc(area[part + 1]?.from ?? next)}`].join(' / ');
    drawArticles(articles);
  } catch (err) {
    if (here()) $('#map').innerHTML = `<p class="err">! ${esc((err as Error).message)}</p>`;
  }
}

const key = (rows: [cls: string, text: string][]) =>
  `<div class="key small">${rows.map(([cls, text]) => `<span><i class="${cls}"></i>${text}</span>`).join('')}</div>`;

function drawAreas(areas: { from: string; permanent: number }[], href: (i: number) => string, end: string | null) {
  const label = (i: number) => `${areas[i]!.from} to ${areas[i + 1]?.from ?? end ?? 'the end'}`;
  /** The letter where it begins, to find the way around. */
  const letter = (i: number) => {
    const [now, before] = [areas[i]!.from[0]!, areas[i - 1]?.from[0]];
    return end === null && /[A-Z]/.test(now) && now !== before ? `<b>${now}</b>` : '';
  };
  $('#map').innerHTML = `${key([
    ['b-open', 'nothing permanent yet'],
    ['b-ext', 'some articles are permanent'],
  ])}<div class="map map--areas">${areas.map((a, i) => `<a class="${a.permanent ? 'b-ext' : 'b-open'}" href="${href(i)}" data-i="${i}" aria-label="${esc(label(i))}">${letter(i)}</a>`).join('')}</div>`;
  if (!matchMedia('(hover:hover)').matches) return;
  const map = $('.map');
  map.onmouseover = (e) => {
    const cell = (e.target as Element).closest<HTMLElement>('[data-i]');
    if (!cell) return;
    const i = Number(cell.dataset.i);
    $('#card').innerHTML = `<div><strong>${esc(label(i))}</strong><p class="dim small">${areas[i]!.permanent ? `${plural(areas[i]!.permanent, 'article')} permanent` : 'nothing permanent yet'}</p></div>`;
    placeCard(cell);
  };
  map.onmouseleave = hideCard;
}

function drawArticles(articles: { page: string; title: string; by: string[] | null }[]) {
  const here = stillHere();
  $('#map').innerHTML = `${key([
    ['b-open', 'not permanent yet'],
    ['b-sel', 'your choice'],
    ['b-perm', 'permanent'],
  ])}<div class="map map--articles" role="group" aria-label="articles">${articles.map((a, i) => `<button class="${a.by ? 'b-perm' : 'b-open'}" data-i="${i}" ${a.by ? '' : 'aria-pressed="false" '}aria-label="${esc(a.title)}, ${a.by ? 'permanent' : 'not permanent yet'}"></button>`).join('')}</div><p class="small all-line"><button class="link" id="all">choose all of them</button></p><div class="pick" role="status"></div>
  <ul class="az">${articles.map((a) => `<li><a href="${esc(wikiPath(a.page))}">${esc(a.title)}</a></li>`).join('')}</ul>`;
  const map = $('.map');
  const cells = [...map.children] as HTMLElement[];
  const pick = $('.pick');
  let shown: number | null = null;
  let drag: { from: number; to: number; off: boolean; on: boolean; x: number; y: number } | null = null;
  let skipClick = false;

  const free = (i: number) => !articles[i]!.by;
  const has = (i: number) => chosen.has(articles[i]!.page);

  const paint = (area?: Set<number>) =>
    cells.forEach((c, i) => {
      if (!free(i)) return;
      const on = area?.has(i) ? !drag!.off : has(i);
      c.classList.toggle('b-sel', on);
      c.setAttribute('aria-pressed', String(on));
    });
  const draw = () => {
    paint();
    const a = shown === null ? null : articles[shown]!;
    pick.innerHTML = a?.by
      ? `<div><p><strong>${esc(a.title)}</strong></p><p class="dim small">already made permanent by ${a.by.map(personLink).join(', ')}</p></div><span class="acts"><a class="btn btn--solid go" href="${esc(wikiPath(a.page))}">read this article</a></span>`
      : choiceBar(`nothing chosen yet. ${TAP} an empty square to start.`);
  };
  const changed = async () => {
    draw();
    await measure().catch(() => {});
    if (here() && !drag?.on) draw();
  };

  /** Squares inside the rectangle between two squares. */
  const area = (i: number, j: number) => {
    const w = getComputedStyle(map).gridTemplateColumns.split(' ').length;
    const [x1, x2] = [i % w, j % w].sort((a, b) => a - b) as [number, number];
    const [y1, y2] = [Math.floor(i / w), Math.floor(j / w)].sort((a, b) => a - b) as [number, number];
    return new Set(cells.flatMap((_, k) => (k % w >= x1 && k % w <= x2 && Math.floor(k / w) >= y1 && Math.floor(k / w) <= y2 && free(k) ? [k] : [])));
  };
  const nearest = (e: PointerEvent) => {
    let best = 0;
    let least = Infinity;
    cells.forEach((c, i) => {
      const r = c.getBoundingClientRect();
      const d = Math.hypot(r.x + r.width / 2 - e.clientX, r.y + r.height / 2 - e.clientY);
      if (d < least) [best, least] = [i, d];
    });
    return best;
  };

  map.onpointerdown = (e) => {
    skipClick = false;
    if (e.button || !e.isPrimary || !cells.length) return;
    const from = nearest(e);
    drag = { from, to: from, off: has(from), on: false, x: e.clientX, y: e.clientY };
  };
  map.onpointermove = (e) => {
    if (!drag || !e.isPrimary) return;
    const to = nearest(e);
    if (!drag.on) {
      if (to === drag.from || Math.hypot(e.clientX - drag.x, e.clientY - drag.y) < 8) return;
      drag.on = true;
      shown = null;
      hideCard();
      map.setPointerCapture(e.pointerId);
    }
    drag.to = to;
    paint(area(drag.from, to));
  };
  map.onpointerup = () => {
    if (drag?.on) {
      for (const i of area(drag.from, drag.to)) {
        if (!drag.off && chosen.size >= MAX_ORDER_ARTICLES && !has(i)) break;
        choose(articles[i]!.page, !drag.off);
      }
      skipClick = true;
      drag = null;
      void changed();
    }
    drag = null;
  };
  map.onpointercancel = () => {
    drag = null;
    draw();
  };
  map.onclick = (e) => {
    if (skipClick) {
      skipClick = false;
      return;
    }
    const cell = (e.target as Element).closest<HTMLElement>('[data-i]');
    if (!cell) return;
    const i = Number(cell.dataset.i);
    shown = free(i) ? null : i;
    if (free(i)) choose(articles[i]!.page);
    void changed();
  };
  if (matchMedia('(hover:hover)').matches) {
    map.onmouseover = (e) => {
      const cell = (e.target as Element).closest<HTMLElement>('[data-i]');
      if (!cell || drag?.on) return;
      const a = articles[Number(cell.dataset.i)]!;
      $('#card').innerHTML = `<div><strong>${esc(a.title)}</strong><p class="dim small">${a.by ? `made permanent by ${a.by.map(esc).join(', ')}` : 'not permanent yet'}</p></div>`;
      placeCard(cell);
    };
    map.onmouseleave = hideCard;
  }
  const all = $<HTMLButtonElement>('#all');
  all.hidden = !articles.some((a) => !a.by);
  all.onclick = () => {
    chooseAll(articles.filter((a) => !a.by).map((a) => a.page));
    shown = null;
    void changed();
  };
  pick.onclick = (e) => {
    if ((e.target as HTMLElement).dataset.do !== 'clear') return;
    chosen.clear();
    draw();
  };
  draw();
}

