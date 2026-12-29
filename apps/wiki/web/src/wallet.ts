import { checkAddress, declinedInWallet, findCoinWallets, loadPocket, POCKET } from '@perm/inscribe';
import { wikiPath } from '../../shared/format';
import { ANONYMOUS } from '../../shared/names';
import { titleOf } from '../../shared/pages';
import { api, type WalletFacts } from './api';
import type { CardFacts } from './cards';
import { $, $$, download, esc, heading, main, num, plural, rule, size, STAR, stillHere, store } from './dom';
import { cardFace, knownArticle, state } from './state';

/**
 * The dashboard of a wallet. It only needs the address, which is public on the
 * chain anyway: nothing is signed, and nothing can be spent from here.
 */

/** Address of the dashboard, kept in this browser only. */
export const myWallet = store('permwiki.wallet', '');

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

const short = (address: string) => `${address.slice(0, 9)}…${address.slice(-6)}`;

export function showWallet() {
  const address = myWallet.get();
  if (address) void showDashboard(address);
  else showConnect();
}

function showConnect(problem = '') {
  const wallets = findCoinWallets('litecoin');
  const pocket = loadPocket();
  main.innerHTML = `${heading('my wallet', 'see every article you PERM\'d, your numbers, your own star, and make cards to share.')}<div class="pane">
  ${wallets.length ? `<div class="acts2">${wallets.map((w, i) => `<button class="btn btn--solid go" data-w="${i}">connect ${esc(w.name)}</button>`).join('')}</div><p class="dim">or enter your address</p>` : ''}
  <form class="wallet-form"><label class="field"><span class="small">the litecoin address your inscriptions were sent to</span><input id="address" type="text" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="ltc1p…"></label><button class="btn ${wallets.length ? '' : 'btn--solid '}go">open my dashboard</button></form>
  ${pocket ? `<p><button class="btn go" id="pocket">what my ${POCKET.name} keeps</button></p>` : ''}
  <p class="err small" id="problem" role="alert">${esc(problem)}</p>
  <p class="dim small">this only looks. you never sign or pay anything here, and your address is remembered in this browser only.${state.payments || pocket ? ` looking for the money in your ${POCKET.name}? <a href="/pocket">open it here</a>.` : ''}</p></div>`;
  const open = (address: string) => {
    try {
      checkAddress('litecoin', address);
    } catch (err) {
      $('#problem').textContent = `! ${(err as Error).message}`;
      return;
    }
    if (address.toLowerCase() === state.sponsor) {
      $('#problem').textContent = "! this is PERM's wallet for sponsored articles, so its articles belong to many people. look for your name in the community instead.";
      return;
    }
    myWallet.set(address);
    void showDashboard(address);
  };
  if (pocket) $('#pocket').onclick = () => open(pocket.keep);
  $('form.wallet-form').onsubmit = (e) => {
    e.preventDefault();
    open($<HTMLInputElement>('#address').value.trim());
  };
  const here = stillHere();
  for (const b of $$('[data-w]')) {
    b.onclick = async () => {
      try {
        const a = await wallets[Number(b.dataset.w)]!.addresses();
        if (here()) open(a.ordinals ?? a.payment ?? '');
      } catch (err) {
        if (here()) $('#problem').textContent = declinedInWallet(err) ? 'you declined in your wallet. nothing was shared.' : `! ${(err as Error).message}`;
      }
    };
  }
}

async function showDashboard(address: string) {
  const here = stillHere();
  main.innerHTML = '<p class="status" role="status">looking up your articles</p>';
  let w: WalletFacts;
  try {
    w = await api.wallet(address);
  } catch (err) {
    if (here()) showConnect(`! ${(err as Error).message}`);
    return;
  }
  if (!here()) return;
  const leave = () => {
    myWallet.set('');
    showConnect();
  };
  const stats = summary(w);
  if (!stats) {
    main.innerHTML = `${heading('my wallet', esc(short(address)))}<div class="missing"><h2>no permanent articles yet</h2><p>articles appear here as soon as they are PERM'd and sent to this address. used another address? open that one instead.</p><div class="acts2"><a class="btn btn--solid go" href="/perm">${STAR}PERM your first article</a><button class="btn go" id="leave">use another address</button></div></div>`;
    $('#leave').onclick = leave;
    return;
  }

  const by = nameOf(w);
  const name = by || ANONYMOUS;
  main.innerHTML = `<section class="me"><canvas class="me-picture" role="img" aria-label="the star of ${esc(name)}"></canvas><div class="me-about"><h1 class="title title--name">${esc(name)}</h1><p class="dim small">${esc(short(address))} <button class="link" id="leave">disconnect</button></p></div><div class="me-more"><p>${by ? 'your star is made from your name, the pattern around it from your wallet. use it as your profile picture anywhere.' : 'your star is made from your address, because you gave no name. whoever compares the two can tell that this wallet is yours.'}</p>
  <div class="acts2"><button class="btn btn--solid go" id="picture-black">save profile picture</button><button class="btn go" id="picture-white">save it in white</button></div></div></section>
  <div class="stats"><div><b>${num(stats.articles)}</b><span class="dim">${stats.articles === 1 ? 'article' : 'articles'} PERM'd</span></div><div><b>${size(stats.bytes)}</b><span class="dim">of knowledge kept forever</span></div><div><b>${num(stats.pieces)}</b><span class="dim">${stats.pieces === 1 ? 'inscription' : 'inscriptions'} on litecoin</span></div><div><b>#${num(stats.place)}</b><span class="dim">of ${plural(stats.wallets, 'wallet')}</span></div></div>
  ${rule('your articles', '*')}<p class="dim">click an article to read it, or make a card of your favorite.</p><div class="cards cards--after mine"></div>${w.articles.length > SHOWN ? '<button class="btn go" id="more">show all</button>' : ''}
  <section class="share" id="share-cards"></section>`;
  $('#leave').onclick = leave;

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
  const drawing = Promise.all([import('./share'), import('./cards')]);
  const box = $('#share-cards');
  let turn = 0;
  const share = async (articles: WalletFacts['articles'], first: 'profile' | 'picture', scroll = false) => {
    const mine = ++turn;
    const [{ shareCards }] = await drawing;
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

  const [, { drawPicture, loadType }] = await drawing;
  await loadType('PERM');
  if (!here()) return;
  const picture = (black: boolean, side: number, canvas = document.createElement('canvas')) => {
    canvas.width = canvas.height = side;
    drawPicture(canvas.getContext('2d')!, name, address, 0, 0, side, black);
    return canvas;
  };
  picture(true, 500, $<HTMLCanvasElement>('.me-picture'));
  for (const color of ['black', 'white'] as const) {
    $(`#picture-${color}`).onclick = () =>
      picture(color === 'black', 1000).toBlob((file) => file && download(`permwiki-profile-${color}.png`, file), 'image/png');
  }
}
