import '@fontsource-variable/source-serif-4/opsz.css';
import '@fontsource-variable/source-serif-4/opsz-italic.css';
import '../../../web/src/styles.css';
import './wiki.css';
import { MOON, SUN } from '../../../web/src/daynight';
import { api } from './api';
import { bindArticle, closeBox, leaveArticle, showArticle } from './article';
import { showBrowse } from './browse';
import { showCommunity, showPerson } from './community';
import { $, $$, esc, main, newVisit } from './dom';
import { showHome } from './home';
import { showLatest } from './latest';
import { showMap } from './map';
import { settleAll } from './jobs';
import { countRounds } from './order';
import { closePocket, showPocket } from './pocket';
import { resumeLine, showChoose, showName, showPay } from './perm';
import { go, startRouter } from './router';
import { bindSearch } from './search';
import { firstVisit, onGuideButton, type GuideTopic } from '@perm/inscribe/guide-seen';
import { refresh, state } from './state';
import { startWalletButton, showWallet } from './wallet';
import { wikiPath } from '../../shared/format';

const TITLES: Record<string, string> = { browse: 'browse', map: 'map', community: 'community', wallet: 'my wallet', pocket: 'my pocket', latest: 'latest', perm: 'PERM an article' };
let last = '';

function show(pathname: string) {
  let path = pathname;
  try {
    path = decodeURIComponent(pathname);
  } catch {
    // Keep it as it is: the article will not be found.
  }
  newVisit();
  leaveArticle();
  closeBox();
  closePocket();
  if (path !== last) scrollTo(0, 0);
  last = path;
  const [, first = '', second, third] = path.split('/');
  document.title = TITLES[first] ? `${TITLES[first]} - permWIKI` : 'permWIKI: human knowledge, kept forever';
  document.body.className = first === '' ? 'on-home' : '';
  for (const a of $$<HTMLAnchorElement>('.nav a, .subnav a')) a.classList.toggle('on', a.getAttribute('href') === `/${first}`);
  resumeLine(path);

  const n = (s?: string) => (s !== undefined && /^\d+$/.test(s) ? Number(s) : undefined);
  if (first === 'wiki' && second) return void showArticle(path.slice('/wiki/'.length));
  if (first === 'browse') return showBrowse(second);
  if (first === 'map') return void showMap(n(second), n(third));
  if (first === 'community') return showCommunity();
  if (first === 'latest') return void showLatest();
  if (first === 'wallet') return showWallet();
  if (first === 'pocket') return showPocket();
  if (first === 'by' && second) return showPerson(path.slice('/by/'.length));
  if (first === 'perm') return second === 'name' ? showName() : second === 'pay' ? showPay() : showChoose(second);
  showHome();
}

function theme(night: boolean) {
  document.documentElement.dataset.theme = night ? 'night' : 'day';
  const other = night ? 'day mode' : 'night mode';
  $('#night').innerHTML = `<svg viewBox="0 0 11 11" aria-hidden="true"><path d="${night ? SUN : MOON}"/></svg>`;
  $('#night').title = other;
  $('#night').ariaLabel = other;
  $<HTMLMetaElement>('meta[name=theme-color]').content = night ? '#0b0b0b' : '#ffffff';
}
const isNight = () => document.documentElement.dataset.theme === 'night';
theme(isNight());
$('#night').onclick = () => {
  theme(!isNight());
  try {
    localStorage.setItem('theme', isNight() ? 'night' : 'day');
  } catch {
    // Not kept for the next visit.
  }
};

$('.top-search').onsubmit = (e) => e.preventDefault();
bindSearch($('.top-search'));
document.addEventListener('click', async (e) => {
  if (!(e.target as Element).closest('[data-random]')) return;
  const { page } = await api.random().catch(() => ({ page: null }));
  if (page) go(wikiPath(page));
});
async function openGuide(about?: GuideTopic) {
  const guide = await import('@perm/inscribe/guide');
  // Somebody who is choosing or paying stays where they are.
  const busy = location.pathname.startsWith('/perm');
  guide.openGuide({ site: 'wiki', pocket: true, swap: !!state.swap, payments: state.payments, about, ...(busy ? {} : { onStart: () => go('/perm') }) });
}
onGuideButton((about) => void openGuide(about));
bindArticle();
startWalletButton();

refresh()
  .then(() => {
    startRouter(show);
    // Not over an article, a linked section or an unfinished payment.
    if (location.pathname === '/' && !location.hash && $('#resume').hidden && firstVisit()) void openGuide();
    // Before finished payments are forgotten.
    countRounds();
    settleAll().catch(() => {
      // Looked at again on the next visit.
    });
  })
  .catch((err: Error) => {
    main.innerHTML = `<p class="err">! ${esc(err.message)}</p>`;
  });
