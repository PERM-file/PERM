import { wikiPath } from '../../shared/format';
import { titleOf } from '../../shared/pages';
import { api, type News } from './api';
import { $, $$, esc, heading, main, num, plural, size, STAR, stillHere } from './dom';
import { personLink } from './state';

/** What happened lately: a ticker for the start page, and a list whose lines can be copied. */

const EVERY_MS = 60_000;
const TITLES = 5;

const titles = (pages: string[], most = TITLES) =>
  `${pages.slice(0, most).map(titleOf).join(', ')}${pages.length > most ? ` and ${num(pages.length - most)} more` : ''}`;

const when = (at: string) => `${at.slice(0, 10)} ${at.slice(11, 16)} UTC`;

/** Names are typed by strangers: nothing in them may look like the next field. */
const field = (s: string) => s.replace(/[|\p{C}\p{Zl}\p{Zp}]+/gu, ' ').replace(/\s+/g, ' ').trim();

/** One line of plain text with everything an announcement needs. */
export function lineOf(n: News): string {
  const parts =
    n.kind === 'articles'
      ? [
          n.by,
          `PERM'd${n.pages.length > 1 ? ` ${num(n.pages.length)} articles` : ''}: ${titles(n.pages)}`,
          `${size(n.bytes)}, ${plural(n.pieces, 'inscription')}`,
          'litecoin',
          `${plural(n.total, 'article')} permanent`,
          ...(n.person ? [`new, supporter ${num(n.person)}`] : []),
        ]
      : n.kind === 'milestone'
        ? ['milestone', `${plural(n.total, 'article')} permanent`, `reached by ${n.by} with ${titleOf(n.page)}`, 'litecoin']
        : ['topic complete', `${n.topic}, all ${num(n.articles)} articles`, `last one by ${n.by}: ${titleOf(n.page)}`, 'litecoin'];
  return [when(n.at), ...parts, `tx ${n.txid}`].map(field).join(' | ');
}

const link = (page: string) => `<a href="${esc(wikiPath(page))}">${esc(titleOf(page))}</a>`;

function row(n: News, i: number): string {
  const [text, about] =
    n.kind === 'articles'
      ? [
          `<strong>${personLink(n.by)}</strong> PERM'd ${n.pages.length > 1 ? `${plural(n.pages.length, 'article')}: ` : ''}${n.pages.slice(0, TITLES).map(link).join(', ')}${n.pages.length > TITLES ? ` and ${num(n.pages.length - TITLES)} more` : ''}`,
          `${size(n.bytes)}, ${plural(n.pieces, 'inscription')}, ${plural(n.total, 'article')} permanent${n.person ? `. welcome, supporter ${num(n.person)}` : ''}`,
        ]
      : n.kind === 'milestone'
        ? [`<strong>${STAR}${plural(n.total, 'article')} permanent</strong>`, `reached by ${personLink(n.by)} with ${link(n.page)}`]
        : [`<strong>${STAR}${esc(n.topic)} is complete</strong>`, `all ${num(n.articles)} articles. the last one by ${personLink(n.by)}: ${link(n.page)}`];
  return `<li><span class="dim small news-at">${when(n.at)}</span><div><p>${text}</p><p class="dim small">${about}</p></div><button class="link small" data-line="${i}">copy line</button></li>`;
}

/** Ask now and then while the page stays open and visible. */
function keepFresh(draw: (news: News[]) => void, failed?: (err: Error) => void) {
  const here = stillHere();
  const ask = async () => {
    if (!here()) return;
    if (!document.hidden) {
      await api.latest().then(
        (news) => here() && draw(news),
        (err: Error) => here() && failed?.(err),
      );
    }
    setTimeout(ask, EVERY_MS);
  };
  return ask();
}

export function showLatest() {
  main.innerHTML = `${heading('latest', 'everything that was PERM\'d lately, as soon as it is confirmed on the blockchain. this page updates by itself.')}<div id="news"><p class="status" role="status">loading</p></div>`;
  let last = '';
  return keepFresh(
    (news) => {
      const now = JSON.stringify(news);
      if (now === last) return;
      last = now;
      $('#news').innerHTML = news.length
        ? `<ol class="news">${news.map(row).join('')}</ol>`
        : `<div class="missing"><h2>nothing yet</h2><p>the first article could be yours.</p><a class="btn btn--solid go" href="/perm">${STAR}PERM an article</a></div>`;
      for (const b of $$('[data-line]')) {
        b.onclick = async () => {
          const line = lineOf(news[Number(b.dataset.line)]!);
          await navigator.clipboard.writeText(line).then(
            () => (b.textContent = 'copied'),
            () => (b.textContent = line),
          );
          setTimeout(() => (b.textContent = 'copy line'), 4_000);
        };
      }
    },
    (err) => {
      if (!last) $('#news').innerHTML = `<p class="err">! ${esc(err.message)}</p>`;
    },
  );
}

const short = (n: News) =>
  n.kind === 'articles'
    ? `${n.by} PERM'd ${titles(n.pages, 2)}`
    : n.kind === 'milestone'
      ? `${plural(n.total, 'article')} permanent`
      : `${n.topic} is complete`;

/** The moving line on the start page. Without news it stays away. */
export function fillTicker() {
  let last = '';
  return keepFresh((news) => {
    const el = $('#ticker');
    const items = news.slice(0, 12).map((n) => `<span>${STAR}${esc(short(n))}</span>`);
    if (!items.length || items.join() === last) return;
    last = items.join();
    // Filled up to at least one screen, then twice in a row, so that it runs around without a gap.
    const once = Array.from({ length: Math.ceil(12 / items.length) }, () => items.join('')).join('');
    el.innerHTML = `<span class="ticker-run" aria-hidden="true"><span>${once}</span><span>${once}</span></span>`;
    el.setAttribute('aria-label', `latest activity: ${news.slice(0, 3).map(short).join('. ')}`);
    el.style.setProperty('--time', `${Math.round(el.querySelector('.ticker-run span')!.textContent!.length / 5)}s`);
    el.hidden = false;
  });
}
