import { hex } from '@scure/base';
import { sha256 } from '@noble/hashes/sha2.js';
import { readInscription } from '@perm/inscribe';
import { PIECE_BYTES, splitFile, wikiPath, type ArticleImage, type ArticleText, type Heading } from '../../shared/format';
import { api, imageUrl, type Reading, type Status } from './api';
import { $, $$, esc, main, STAR, stillHere } from './dom';
import { go } from './router';
import { about, chosen, choose, cardFace, feeOf, isPermanent, personLink, state } from './state';

const wide = () => innerWidth > 900;
let urls: string[] = [];
let spy: IntersectionObserver | null = null;

export function leaveArticle() {
  urls.forEach((u) => URL.revokeObjectURL(u));
  urls = [];
  spy?.disconnect();
  hideCard();
}

export async function showArticle(page: string) {
  const here = stillHere();
  main.innerHTML = '<p class="status" role="status">opening the article</p>';
  let article: Status | Reading;
  try {
    article = await api.page(page);
  } catch (err) {
    if (!here()) return;
    const missing = (err as { status?: number }).status === 404;
    main.innerHTML = `<div class="missing"><h1>${esc(page.replaceAll('_', ' '))}</h1><p>${missing ? 'this edition has no article with this name.' : esc((err as Error).message)}</p>${missing ? '<a class="btn btn--solid go" href="/browse">browse articles</a>' : '<button class="btn btn--solid go" id="again">try again</button>'}</div>`;
    const again = $('#again');
    if (again) again.onclick = () => go(location.pathname, true);
    return;
  }
  if (!here()) return;
  // Another name for this article: show the real one in the address.
  if (article.page !== page) history.replaceState(null, '', wikiPath(article.page) + location.hash);
  document.title = `${article.title} - permWIKI`;
  if (article.permanent) return showPermanent(article);
  showReading(article as Reading);
}

function layout(title: string, by: string, contents: Heading[], under = '') {
  const toc = contents.length
    ? `<details class="toc"${wide() ? ' open' : ''}><summary>contents</summary><ol>${contents.map(([level, text, id]) => `<li class="d${level}"><a href="#${esc(encodeURIComponent(id))}">${esc(text)}</a></li>`).join('')}</ol></details>`
    : '';
  main.innerHTML = `<article class="art">${toc}<div class="art-main"><div class="art-head"><h1>${esc(title)}</h1><p class="by small">${by}</p></div>${under}<div class="wiki" id="wiki"></div><div id="end"></div></div></article>`;
  if (!wide() && toc) $('.art-head').after($('.toc'));
}

// --- Not permanent yet ------------------------------------------------------------------

function showReading(a: Reading) {
  const banner = `<aside class="open-note"><div><p><strong>[ ] not permanent yet</strong></p><p class="dim small" id="price">you read a copy that could still disappear. PERM it, and it stays forever, with your name under it.</p></div><button class="btn btn--solid go" data-perm>${STAR}PERM this article</button></aside>`;
  layout(a.title, `<span class="dim">from wikipedia, edition ${esc(state.edition)}</span>`, a.contents, banner);
  $('#wiki').innerHTML = a.html;
  prepare(a.images, (i) => imageUrl(a.paths[i]!));
  $('#end').innerHTML = `<section class="credit"><p><strong>keep "${esc(a.title)}" forever</strong></p><p class="dim">nobody made this article permanent yet. be the first, and your name will stand here.</p><div><button class="btn btn--solid go" data-perm>${STAR}PERM this article</button></div></section>${license(a)}`;
  for (const b of $$('[data-perm]')) {
    b.onclick = () => {
      chosen.clear();
      choose(a.page);
      go('/perm/name');
    };
  }
  jumpToHash();
  const here = stillHere();
  api
    .quote([a.page])
    .then(([q]) => {
      if (!here() || !q || q.missing) return;
      $('#price').textContent = q.held
        ? 'somebody is making this article permanent right now.'
        : `keeping it forever costs ${about(feeOf([q.size]))}, paid to the network. your name will stand under it.`;
    })
    .catch(() => {});
}

// --- Permanent ----------------------------------------------------------------------------

const digest = (bytes: Uint8Array) => hex.encode(sha256(bytes));

export async function unpack(file: Uint8Array): Promise<{ text: ArticleText; imagesAt: number }> {
  const { text, imagesAt } = splitFile(file);
  const stream = new Blob([text as BlobPart]).stream().pipeThrough(new DecompressionStream('gzip'));
  return { text: (await new Response(stream).json()) as ArticleText, imagesAt };
}

async function showPermanent(s: Status) {
  const here = stillHere();
  const names = [...new Set(s.claims.map((c) => c.by))].map(personLink).join(', ');
  const want = s.manifest!.pieces;
  try {
    const file = await api.file(s.page);
    if (!here()) return;
    const good = want.map((hash, i) => digest(file.subarray(i * PIECE_BYTES, (i + 1) * PIECE_BYTES)) === hash);
    const all = good.every(Boolean) && file.length === s.manifest!.size;
    if (!all) throw new Error('the pieces of this article do not match their fingerprints, so it is not shown.');
    const { text, imagesAt } = await unpack(file);
    if (!here()) return;
    layout(text.title, `<span role="status">[x] permanent, verified original</span><span>made permanent by ${names}</span>`, text.contents);
    $('#wiki').innerHTML = text.html;
    let at = imagesAt;
    const sources = text.images.map((im) => {
      const url = URL.createObjectURL(new Blob([file.slice(at, (at += im.size))], { type: im.mime }));
      urls.push(url);
      return url;
    });
    prepare(text.images, (i) => sources[i]!);
    $('#end').innerHTML = `<section class="credit"><p class="dim">this article was made permanent by</p><h2>${names}</h2><div>${s.claims.map((c) => pieceRow(c, want)).join('')}</div><p class="dim small">[x] means your browser checked that the piece is unchanged. "check on the blockchain" reads the piece from litecoin and compares it.</p></section>${license(text)}`;
    for (const b of $$<HTMLButtonElement>('[data-check]')) b.onclick = () => checkOnChain(b, want);
    jumpToHash();
  } catch (err) {
    if (here()) main.innerHTML = `<div class="missing"><h1>${esc(s.title)}</h1><p class="err">! ${esc((err as Error).message)}</p></div>`;
  }
}

const pieceRow = (c: Status['claims'][number], want: string[]) =>
  `<div class="blk"><span>[x]</span><span>piece ${c.piece} of ${want.length}, by ${personLink(c.by)}${c.confirmed ? '' : ' <span class="dim">(waiting for its block)</span>'}</span><span class="small"><button class="link" data-check="${c.piece}" data-tx="${esc(c.txid)}">check on the blockchain</button> <a href="https://litecoinspace.org/tx/${esc(c.txid)}" target="_blank" rel="noreferrer">record</a></span></div>`;

async function checkOnChain(button: HTMLButtonElement, want: string[]) {
  button.disabled = true;
  button.textContent = 'reading the blockchain';
  try {
    const found = readInscription(await api.txHex(button.dataset.tx!));
    const same = !!found && digest(found.body) === want[Number(button.dataset.check) - 1];
    button.textContent = same ? '[x] the same on the blockchain' : '! different on the blockchain';
  } catch {
    button.textContent = 'not reachable. try again';
    button.disabled = false;
  }
}

function license(a: { title: string; page: string; revision: number; source: string }) {
  const history = `https://en.wikipedia.org/w/index.php?title=${encodeURIComponent(a.page)}&action=history`;
  const out = (href: string, text: string) => `<a href="${esc(href)}" target="_blank" rel="noreferrer">${text}</a>`;
  return `<div class="lic"><p>text: ${out(a.source, `"${esc(a.title)}" on wikipedia`)}, version ${a.revision}, by ${out(history, 'its contributors')}, ${out('https://creativecommons.org/licenses/by-sa/4.0/', 'CC BY-SA 4.0')}.</p><p>changes: new layout, images scaled down, audio, video, some navigation and images without a free license removed. each image has its own license: open it to find the source.</p></div>`;
}

// --- The text -------------------------------------------------------------------------------

function prepare(images: ArticleImage[], source: (i: number) => string) {
  const wiki = $('#wiki');
  for (const img of $$<HTMLImageElement>('img[data-i]', wiki)) {
    const i = Number(img.dataset.i);
    const im = images[i];
    if (!im) {
      img.remove();
      continue;
    }
    if (!img.classList.contains('math')) {
      const frame = document.createElement('span');
      const big = im.w >= 60;
      frame.className = `im${big ? ' big' : ''}${/\.svg/i.test(im.name) ? ' svg' : ''}`;
      frame.style.cssText = `width:${im.w}px;aspect-ratio:${im.w}/${im.h}`;
      frame.dataset.name = im.name;
      if (big) {
        frame.tabIndex = 0;
        frame.setAttribute('role', 'button');
        frame.setAttribute('aria-label', `enlarge image${img.alt ? `: ${img.alt}` : ''}`);
      }
      img.replaceWith(frame);
      frame.append(img);
      img.onload = () => frame.classList.add('in');
      img.onerror = () => frame.classList.add('gone');
      img.loading = 'lazy';
    }
    img.src = source(i);
  }
  for (const a of $$<HTMLAnchorElement>('a[href]', wiki)) {
    const href = a.getAttribute('href')!;
    if (href.startsWith('/wiki/')) {
      const page = pageOf(href);
      a.dataset.page = page;
      if (isPermanent(page)) a.classList.add('kept');
    } else if (!href.startsWith('#')) {
      a.target = '_blank';
      a.rel = 'noreferrer';
    }
  }
  for (const t of $$('table', wiki)) {
    if (t.closest('.tw, .infobox, .sidebar, .clade')) continue;
    const scroll = document.createElement('div');
    scroll.className = 'tw';
    t.replaceWith(scroll);
    scroll.append(t);
  }
  const links = new Map($$<HTMLAnchorElement>('.toc a').map((a) => [decodeURIComponent(a.hash.slice(1)), a]));
  spy = new IntersectionObserver(
    (entries) => {
      for (const e of entries) {
        const link = links.get(e.target.id);
        if (!e.isIntersecting || !link) continue;
        links.forEach((x) => x.classList.toggle('on', x === link));
      }
    },
    { rootMargin: '-80px 0px -70% 0px' },
  );
  for (const h of $$('h2, h3', wiki)) spy.observe(h);
}

const pageOf = (href: string) => {
  try {
    return decodeURIComponent(href.slice('/wiki/'.length).split('#')[0]!);
  } catch {
    return '';
  }
};

function jumpToHash() {
  if (location.hash.length > 1) jump(location.hash);
}

function jump(hash: string) {
  let id = hash.slice(1);
  try {
    id = decodeURIComponent(id);
  } catch {
    // Not encoded: use it as it is.
  }
  const target = document.getElementById(id);
  if (!target || !main.contains(target)) return;
  target.scrollIntoView({ block: 'start' });
  if (/^H\d$/.test(target.tagName)) return;
  target.classList.add('cur');
  setTimeout(() => target.classList.remove('cur'), 1600);
}

// --- Previews and enlarged images -----------------------------------------------------------------

const card = $('#card');
const box = $<HTMLDialogElement>('#box');
let hover = 0;

export function hideCard() {
  clearTimeout(hover);
  card.hidden = true;
}

export function placeCard(near: Element) {
  const r = near.getBoundingClientRect();
  card.hidden = false;
  const below = r.bottom + card.offsetHeight + 12 < innerHeight;
  const top = below ? r.bottom + 8 : Math.max(8, r.top - card.offsetHeight - 8);
  card.style.left = `${Math.max(12, Math.min(r.left, innerWidth - card.offsetWidth - 16)) + scrollX}px`;
  card.style.top = `${top + scrollY}px`;
}

async function preview(link: HTMLAnchorElement) {
  const mine = hover;
  const facts = await api.facts(link.dataset.page!).catch(() => null);
  if (!facts || mine !== hover || !link.isConnected) return;
  card.innerHTML = `<div class="${facts.image ? '' : 'nothing'}">${cardFace(facts)}<span class="dim small">${isPermanent(facts.page) ? '[x] permanent' : '[ ] not permanent yet'}</span></div>`;
  placeCard(link);
}

function zoom(frame: HTMLElement) {
  const img = $<HTMLImageElement>('img', frame);
  const figure = frame.closest('figure, .tsingle, .gallerybox, .thumbinner, td');
  const caption = figure?.querySelector('figcaption, .thumbcaption, .gallerytext, .infobox-caption')?.textContent ?? img.alt;
  const file = frame.dataset.name!.replace(/\.svg\.png$/i, '.svg').replace(/^\d+px-/, '');
  box.innerHTML = `<img alt="${esc(img.alt)}" src="${esc(img.src)}"><p>${esc(caption.replace(/\[\s*\w+\s*\]/g, '').trim())}</p><div class="row2"><a href="https://commons.wikimedia.org/wiki/File:${encodeURIComponent(file)}" target="_blank" rel="noreferrer">author, license and original</a><button class="btn">close</button></div>`;
  $('button', box).onclick = () => box.close();
  box.showModal();
}

export function bindArticle() {
  if (matchMedia('(hover:hover)').matches) {
    main.addEventListener('mouseover', (e) => {
      const link = (e.target as Element).closest<HTMLAnchorElement>('.wiki a[data-page]');
      if (!(e.target as Element).closest('.map')) hideCard();
      if (link) hover = window.setTimeout(() => preview(link), 350);
    });
    main.addEventListener('mouseleave', hideCard);
  }
  box.addEventListener('click', (e) => {
    if (e.target === box) box.close();
  });
  main.addEventListener('click', (e) => {
    const target = e.target as Element;
    const frame = target.closest<HTMLElement>('.im.big.in');
    if (frame) {
      e.preventDefault();
      return zoom(frame);
    }
    const link = target.closest<HTMLAnchorElement>('a[href^="#"]');
    if (!link) return;
    e.preventDefault();
    history.replaceState(null, '', location.pathname + link.getAttribute('href'));
    jump(link.getAttribute('href')!);
  });
  main.addEventListener('keydown', (e) => {
    const target = e.target as HTMLElement;
    if ((e.key !== 'Enter' && e.key !== ' ') || !target.matches('.im.big.in')) return;
    e.preventDefault();
    zoom(target);
  });
}

export const closeBox = () => box.open && box.close();
