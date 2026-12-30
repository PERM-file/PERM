import { disconnect, keptAt, loadAccount, loadPocket, openConnect, paintPicture, pictureAddress, POCKET, saveAccount, savePicture, shortAddress, shownAccount, watchAccount, type Shown } from '@perm/inscribe';
import { wikiPath } from '../../shared/format';
import { ANONYMOUS } from '../../shared/names';
import { titleOf } from '../../shared/pages';
import { api, type WalletFacts } from './api';
import type { CardFacts } from './cards';
import { $, esc, heading, main, num, plural, rule, size, STAR, stillHere, store } from './dom';
import { openPocketCard } from './pocket';
import { go } from './router';
import { cardFace, knownArticle, state } from './state';

/**
 * The dashboard of a wallet. It only needs the address, which is public on the
 * chain anyway: nothing is signed, and nothing can be spent from here.
 */

const SHOWN = 60;

export function summary(w: WalletFacts): CardFacts['wallet'] {
  if (!w.articles.length) return null;
  const since = w.articles.reduce((first, a) => (a.at < first ? a.at : first), w.articles[0]!.at);
  return {
    articles: w.articles.length,
    bytes: w.articles.reduce((n, a) => n + a.bytes, 0),
    pieces: w.articles.reduce((n, a) => n + a.pieces, 0),
    place: w.place,
    wallets: w.wallets,
    since: new Date(since).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' }),
  };
}

/** The name used most; people without one stay anonymous. */
function nameOf(w: WalletFacts): string {
  const count = new Map<string, number>();
  for (const a of w.articles) for (const by of a.by) if (by !== ANONYMOUS) count.set(by, (count.get(by) ?? 0) + 1);
  return [...count].sort((a, b) => b[1] - a[1])[0]?.[0] ?? '';
}

/** The header's button: connect, or open the dashboard. */
export function startWalletButton() {
  // Before there was a button, the page remembered only an address.
  const before = store('permwiki.wallet', '');
  if (before.get()) {
    if (!loadAccount() && before.get() !== loadPocket()?.keep) rememberWallet(before.get());
    before.set('');
  }
  const button = $('#wallet-button');
  const draw = () => {
    const shown = shownAccount();
    const picture = pictureAddress();
    const label = shown?.kind === 'pocket' ? `my ${POCKET.name}` : shown ? shortAddress(shown.address) : '';
    button.innerHTML = shown ? `<span${picture ? ' class="wallet-label"' : ''}>${esc(label)}</span>` : 'connect<span class="wallet-more"> wallet</span>';
    button.setAttribute('aria-label', shown ? `my dashboard, ${label}` : 'connect wallet');
    if (picture) button.prepend(paintPicture(Object.assign(document.createElement('canvas'), { className: 'wallet-picture', ariaHidden: 'true' }), picture, 46, { letters: false }));
    button.classList.toggle('btn--solid', !shown);
    button.title = shown ? 'open my dashboard' : '';
  };
  button.onclick = () => (shownAccount() ? go('/wallet') : connect());
  draw();
  watchAccount(() => {
    draw();
    if (location.pathname === '/wallet') go('/wallet', true);
  });
}

/** An address that was typed in on this site: something to look at, if nothing is connected. */
export function rememberWallet(address: string) {
  if (!loadAccount()) saveAccount({ kind: 'litecoin', name: '', address, viewing: true });
}

const connect = () =>
  openConnect({
    pocket: state.payments,
    refuse: (address) => (address.toLowerCase() === state.sponsor ? "this is PERM's wallet for sponsored articles, so its articles belong to many people. look for your name in the community instead." : null),
  });

export function showWallet() {
  const shown = shownAccount();
  const addresses = keptAt();
  if (addresses.length) return void showDashboard(addresses, shown!);
  const about = 'every article you PERM\'d, your numbers, your own star, and cards to share.';
  if (!shown) {
    main.innerHTML = `${heading('my wallet', about)}<div class="pane"><div class="acts2"><button class="btn btn--solid go" id="connect">connect wallet</button></div><p class="dim small">solana or litecoin. it only shares your address: nothing to sign, nothing to pay. it is remembered in this browser only.</p></div>`;
    $('#connect').onclick = connect;
    return;
  }
  // A solana wallet whose pocket is not open here: the articles are kept there.
  main.innerHTML = `${profile(shown, esc(shown.name || 'my wallet'))}${rule(`my ${POCKET.name}`, '$')}<div id="pocket-card"></div>${rule('my articles', '*')}<p class="dim">${state.payments ? `articles are written on litecoin, so they are not listed under your solana address. your ${POCKET.name} keeps them: open it above and they show up here, on any device.` : 'your articles will be listed here as soon as saving them opens.'}</p>`;
  bindIdentity();
  if (state.payments) openPocketCard($('#pocket-card'));
  else $('#pocket-card').innerHTML = `<p>your ${POCKET.name} pays for articles with SOL or litecoin. it opens here together with payments.</p>`;
}

/** Everybody who connects has a picture, before the first article. */
function profile(shown: Shown, title: string) {
  const head = `<h1 class="title title--name">${title}</h1>${identity(shown)}`;
  if (!pictureAddress()) return `${head}<p class="small">connect your wallet once more to get your profile picture. <button class="link" id="connect">connect</button></p>`;
  const looking = shown.kind === 'litecoin' && shown.viewing;
  return `<section class="me"><canvas class="me-picture" role="img" aria-label="profile picture of this wallet"></canvas><div class="me-about">${head}</div><div class="me-more"><p>${looking ? 'the profile picture of this address, the same on permWIKI and perm.cx.' : 'your profile picture. it is made from your wallet and is the same on permWIKI and perm.cx. use it anywhere.'}</p><p class="dim small">whoever compares the picture with the address can tell that they belong together.</p>
  <div class="acts2"><button class="btn btn--solid go" id="picture-black">save profile picture</button><button class="btn go" id="picture-white">save it in white</button></div></div></section>`;
}

const identity = (shown: Shown) => {
  const wallet = loadPocket()?.wallet;
  const fileOnly = shown.kind === 'pocket' && !wallet;
  return `<p class="dim small me-id"><span title="${esc(shown.address)}">${shown.kind === 'litecoin' && shown.viewing ? 'looking at ' : ''}${esc(shortAddress(shown.address))}</span> <button class="link" id="${fileOnly ? 'connect' : 'leave'}">${fileOnly ? 'connect a wallet too' : 'disconnect'}</button></p>${wallet ? `<p class="dim small">disconnecting also closes your ${POCKET.name} in this browser. the money stays in it, and ${esc(wallet)} opens it again.</p>` : ''}`;
};
function bindIdentity() {
  const leave = main.querySelector<HTMLElement>('#leave');
  if (leave) leave.onclick = disconnect;
  const other = main.querySelector<HTMLElement>('#connect');
  if (other) other.onclick = connect;
  const picture = pictureAddress();
  const canvas = main.querySelector<HTMLCanvasElement>('.me-picture');
  if (!picture || !canvas) return;
  paintPicture(canvas, picture, 500);
  $('#picture-black').onclick = () => savePicture(picture, true);
  $('#picture-white').onclick = () => savePicture(picture, false);
}

/** The wallet and the pocket of one person count together. */
export function together(all: WalletFacts[]): WalletFacts {
  const seen = new Set<string>();
  return {
    articles: all.flatMap((w) => w.articles).filter((a) => !seen.has(a.page) && seen.add(a.page)).sort((a, b) => (a.at < b.at ? 1 : -1)),
    place: Math.min(...all.filter((w) => w.articles.length).map((w) => w.place), all[0]!.wallets),
    wallets: all[0]!.wallets,
  };
}

async function showDashboard(addresses: string[], shown: Shown) {
  const address = addresses[0]!;
  const here = stillHere();
  main.innerHTML = '<p class="status" role="status">looking up your articles</p>';
  let w: WalletFacts;
  try {
    w = together(await Promise.all(addresses.map((a) => api.wallet(a))));
  } catch (err) {
    if (!here()) return;
    main.innerHTML = `${heading('my wallet', '')}${identity(shown)}<p class="err">! ${esc((err as Error).message)}</p><button class="btn go" id="again">try again</button>`;
    bindIdentity();
    $('#again').onclick = showWallet;
    return;
  }
  if (!here()) return;
  const pocket = loadPocket() ? `${rule(`my ${POCKET.name}`, '$')}<div id="pocket-card"></div>` : '';
  const stats = summary(w);
  if (!stats) {
    main.innerHTML = `${profile(shown, esc(shown.name || 'my wallet'))}${pocket}${rule('my articles', '*')}<div class="missing"><h2>no permanent articles yet</h2><p>articles appear here as soon as they are PERM'd and sent to this wallet. used another one? disconnect and connect that one.</p><div class="acts2"><a class="btn btn--solid go" href="/perm">${STAR}PERM your first article</a></div></div>`;
    bindIdentity();
    if (pocket) openPocketCard($('#pocket-card'));
    return;
  }

  const by = nameOf(w);
  const name = by || ANONYMOUS;
  main.innerHTML = `${profile(shown, esc(name))}
  <div class="stats"><div><b>${num(stats.articles)}</b><span class="dim">${stats.articles === 1 ? 'article' : 'articles'} PERM'd</span></div><div><b>${size(stats.bytes)}</b><span class="dim">of knowledge kept forever</span></div><div><b>${num(stats.pieces)}</b><span class="dim">${stats.pieces === 1 ? 'inscription' : 'inscriptions'} on litecoin</span></div><div><b>#${num(stats.place)}</b><span class="dim">of ${plural(stats.wallets, 'wallet')}</span></div></div>
  ${pocket}${rule('your articles', '*')}<p class="dim">click an article to read it, or make a card of your favorite.</p><div class="cards cards--after mine"></div>${w.articles.length > SHOWN ? '<button class="btn go" id="more">show all</button>' : ''}
  <section class="share" id="share-cards"></section>`;
  bindIdentity();
  if (pocket) openPocketCard($('#pocket-card'));

  const cards = $('.mine');
  const list = (from: number, to: number) => {
    for (const a of w.articles.slice(from, to)) {
      const box = document.createElement('div');
      const link = document.createElement('a');
      link.href = wikiPath(a.page);
      link.innerHTML = cardFace(knownArticle(a.page) ?? { title: titleOf(a.page), lead: '', image: null });
      const make = document.createElement('button');
      make.className = 'link small';
      make.textContent = 'make a card';
      make.setAttribute('aria-label', `make a card of ${titleOf(a.page)}`);
      make.onclick = () => share([a], 'picture', true);
      box.append(link, make);
      cards.append(box);
      if (knownArticle(a.page)) continue;
      api.facts(a.page).then(
        (f) => here() && (link.innerHTML = cardFace(f)),
        () => {},
      );
    }
  };
  list(0, SHOWN);
  const more = main.querySelector<HTMLElement>('#more');
  if (more) {
    more.onclick = () => {
      more.remove();
      list(SHOWN, w.articles.length);
    };
  }

  // The typeface and the drawing come on their own: the page is readable without them.
  const drawing = import('./share');
  const box = $('#share-cards');
  let turn = 0;
  const share = async (articles: WalletFacts['articles'], first: 'profile' | 'picture', scroll = false) => {
    const mine = ++turn;
    const { shareCards } = await drawing;
    if (!here() || mine !== turn) return;
    const one = articles.length === 1 && stats.articles > 1;
    // A fresh box, so that a slower drawing for an earlier choice ends up nowhere.
    const fresh = document.createElement('div');
    fresh.className = 'share-in';
    box.replaceChildren(fresh);
    if (scroll) box.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion:reduce)').matches ? 'auto' : 'smooth' });
    await shareCards(
      fresh,
      {
        by,
        address,
        articles: articles.map((a) => ({ page: a.page, title: titleOf(a.page) })),
        bytes: articles.reduce((n, a) => n + a.bytes, 0),
        txid: articles[0]!.txid,
        at: articles[0]!.at,
        wallet: stats,
      },
      {
        title: one ? `cards for ${esc(titleOf(articles[0]!.page))}` : 'cards to share',
        about: one ? '<button class="link" data-all>back to all my articles</button>' : 'with your numbers and all your articles. for a single one, choose "make a card" above.',
        first,
        justNow: false,
      },
    );
    const all = fresh.querySelector<HTMLElement>('[data-all]');
    if (all) all.onclick = () => share(w.articles, 'profile');
  };
  void share(w.articles, 'profile').catch(() => {});
}
