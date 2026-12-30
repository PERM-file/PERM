import { pictureAddress } from '@perm/inscribe/account';
import { ANONYMOUS } from '../../shared/names';
import { api, imageUrl } from './api';
import { CARDS, drawCard, HEIGHT, loadImage, loadType, WIDTH, type Card, type CardFacts } from './cards';
import { $, $$, download, stillHere } from './dom';
import { knownArticle, people, state } from './state';

/** Offers pictures to post, right after somebody made articles permanent. */

export interface Shared {
  /** Name under the articles; empty for anonymous. */
  by: string;
  /** Address the inscriptions went to, or the payment's own when they went to somebody else. */
  address: string;
  /** The address is the payment's own. */
  given?: boolean;
  articles: { page: string; title: string }[];
  bytes: number;
  txid: string;
  /** Day it was done; today without it. */
  at?: string;
  wallet: CardFacts['wallet'];
}

/** Someone who stayed anonymous should know this before posting. */
const WALLET = "the star is the one of your profile picture. it comes from your wallet's address: whoever compares the two can tell which wallet is yours.";
const NO_NAME = 'you gave no name, so your star comes from the address that keeps your articles. whoever compares the two can tell which wallet is yours.';
const NO_WALLET = 'you gave no name, so your star comes from this payment. whoever compares the two can tell that it was yours.';

export interface Look {
  title: string;
  about: string;
  /** Card to start with. */
  first?: Card['id'];
  /** Right after paying, or later from the dashboard. */
  justNow: boolean;
}

export const day = (at?: string) =>
  (at ? new Date(at) : new Date()).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' });

/** The address goes on the cards once the site is meant to be found. */
const site = () => (state.listed ? location.host : '');

const message = (s: Shared, justNow: boolean) => {
  const one = s.articles.length === 1;
  return `i ${justNow ? 'just ' : ''}PERM'd ${one ? `"${s.articles[0]!.title}"` : `${s.articles.length} wikipedia articles`} on permWIKI. nobody can ever delete ${one ? 'it' : 'them'}. who is next?${state.listed ? ` ${location.origin}` : ''}`;
};

async function pictureOf(page: string): Promise<HTMLImageElement | null> {
  try {
    const image = knownArticle(page)?.image ?? (await api.facts(page)).image;
    return image ? await loadImage(imageUrl(image)) : null;
  } catch {
    // Not every article has a picture, and the cards work without one.
    return null;
  }
}

async function gather(s: Shared): Promise<CardFacts> {
  const name = s.by || ANONYMOUS;
  const titles = s.articles.map((a) => a.title);
  const [mark, pictures] = await Promise.all([
    loadImage('/mark.png'),
    Promise.all(s.articles.slice(0, 8).map((a) => pictureOf(a.page))),
    loadType(`${name}${titles.join('')}`),
  ]);
  return {
    name,
    seed: pictureAddress() ?? (s.by || s.address),
    titles,
    pictures: pictures.filter((p) => p !== null).slice(0, 4),
    people: people().length,
    articles: state.permanent.length,
    bytes: s.bytes,
    day: day(s.at),
    txid: s.txid,
    wallet: s.wallet,
    site: site(),
    mark,
  };
}

export async function shareCards(el: HTMLElement, s: Shared, look: Look) {
  const here = stillHere();
  el.innerHTML = '<p class="status" role="status">drawing your cards</p>';
  let facts: CardFacts;
  try {
    facts = await gather(s);
  } catch {
    if (here()) el.innerHTML = '';
    return;
  }
  if (!here()) return;

  const cards = CARDS.filter((c) => (c.id === 'picture' ? facts.pictures.length > 0 : c.id !== 'profile' || facts.wallet !== null));
  // Phones hand the picture to the app directly; computers go through the clipboard.
  const probe = new File([''], 'card.png', { type: 'image/png' });
  const sheet = matchMedia('(pointer:coarse)').matches && !!navigator.canShare?.({ files: [probe] });
  const canCopy = !!navigator.clipboard?.write && 'ClipboardItem' in window;
  el.innerHTML = `<h2 class="share-title">${look.title}</h2><p class="dim">${look.about}</p>
  <canvas class="share-card" id="share-card" role="img"></canvas>
  <div class="share-picks" role="group" aria-label="card styles">${cards.map((c) => `<button data-card="${c.id}"><canvas aria-hidden="true"></canvas><span class="small">${c.label}</span></button>`).join('')}</div>
  <div class="share-acts">${sheet ? '<button class="btn btn--solid go" id="share">share</button>' : '<button class="btn btn--solid go" id="post">post on X</button>'}<button class="btn go" id="save-card">save picture</button>${canCopy && !sheet ? '<button class="btn go" id="copy-card">copy picture</button>' : ''}<button class="btn go" id="copy-text">copy text</button><button class="btn go" id="flip"></button></div>
  ${pictureAddress() ? `<p class="small">${WALLET}</p>` : s.by ? '' : `<p class="small">${s.given ? NO_WALLET : NO_NAME}</p>`}<p class="small dim" id="share-note" role="status">${sheet ? '' : 'X opens with the text. your picture is copied, so you only have to paste it.'}</p>`;

  const canvas = $<HTMLCanvasElement>('#share-card', el);
  const note = $('#share-note', el);
  const text = message(s, look.justNow);
  const black = new Map<Card, boolean>(cards.map((c) => [c, c.black]));
  let card = cards.find((c) => c.id === look.first) ?? cards[0]!;
  let picture: Promise<Blob>;

  const thumb = (c: Card) => {
    const full = document.createElement('canvas');
    drawCard(full, c, facts, black.get(c)!);
    const small = $<HTMLCanvasElement>(`[data-card="${c.id}"] canvas`, el);
    small.width = WIDTH / 4;
    small.height = HEIGHT / 4;
    const x = small.getContext('2d')!;
    x.imageSmoothingQuality = 'high';
    x.drawImage(full, 0, 0, small.width, small.height);
  };
  const show = () => {
    drawCard(canvas, card, facts, black.get(card)!);
    canvas.setAttribute('aria-label', `card "${card.label}": ${facts.titles.join(', ')}, PERM'd by ${facts.name}`);
    // Ready before anyone clicks: browsers only allow copying and sharing right after a click.
    picture = new Promise((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('the picture could not be made'))), 'image/png'));
    for (const b of $$('[data-card]', el)) b.setAttribute('aria-pressed', String(b.dataset.card === card.id));
    $('#flip', el).textContent = black.get(card) ? 'make it white' : 'make it black';
  };
  const save = async () => download(`permwiki-${card.id}.png`, await picture);
  const copy = () => navigator.clipboard.write([new ClipboardItem({ 'image/png': picture })]);
  const on = (id: string, act: () => unknown) => {
    const b = el.querySelector<HTMLElement>(id);
    if (b) b.onclick = act;
  };

  for (const c of cards) {
    thumb(c);
    $(`[data-card="${c.id}"]`, el).onclick = () => {
      card = c;
      show();
    };
  }
  on('#flip', () => {
    black.set(card, !black.get(card));
    thumb(card);
    show();
  });
  on('#save-card', save);
  on('#copy-card', () =>
    copy().then(
      () => (note.textContent = 'picture copied.'),
      () => (note.textContent = 'your browser does not copy pictures. please save it instead.'),
    ),
  );
  on('#copy-text', () =>
    navigator.clipboard.writeText(text).then(
      () => (note.textContent = 'text copied.'),
      () => (note.textContent = text),
    ),
  );
  on('#post', async () => {
    const copied = canCopy && (await copy().then(() => true, () => false));
    if (!copied) await save();
    note.textContent = copied
      ? 'picture copied. paste it into your post on X.'
      : 'picture saved. add it to your post on X.';
    window.open(`https://x.com/intent/post?text=${encodeURIComponent(text)}`, '_blank', 'noopener');
  });
  on('#share', async () => {
    const file = new File([await picture], `permwiki-${card.id}.png`, { type: 'image/png' });
    await navigator.share({ files: [file], text }).catch((err: Error) => {
      if (err.name !== 'AbortError') note.textContent = 'sharing did not work here. please save the picture instead.';
    });
  });
  show();
}
