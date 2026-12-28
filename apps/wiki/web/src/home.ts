import { wikiPath } from '../../shared/format';
import { $, bar, cut, esc, main, num, rule, STAR } from './dom';
import { circle } from './community';
import { fillTicker } from './latest';
import { bindSearch } from './search';
import { isPermanent, makers, picture, state, topics } from './state';

const LOGO = [
  '__        __ ___  _  __ ___ ',
  '\\ \\      / /|_ _|| |/ /|_ _|',
  " \\ \\ /\\ / /  | | | ' /  | | ",
  '  \\ V  V /   | | | . \\  | | ',
  '   \\_/\\_/   |___||_|\\_\\|___|',
].join('\n');

export function showHome() {
  const kept = state.permanent.length;
  const all = topics.flatMap((t) => t.articles).filter((a) => a.image);
  // The same article for everyone, a new one every day.
  const today = all[(Math.floor(Date.now() / 86_400_000) * 37) % all.length]!;
  const tiles = topics.map((t) => {
    const n = t.articles.filter((a) => isPermanent(a.page)).length;
    const pictures = t.articles.filter((a) => a.image).slice(0, 3);
    return `<a href="/browse/${t.slug}"><span class="trio">${pictures.map((a) => picture(a.image)).join('')}</span><strong>${t.name}</strong><span class="dim small">${n} of ${t.articles.length} permanent</span></a>`;
  });
  main.innerHTML = `<a class="ticker" id="ticker" href="/latest" aria-label="latest activity" hidden></a><section class="hero"><img class="hero-logo ink" src="/logo.png" alt="the PERM logo: a circle of people holding hands under a star" width="477" height="480"><div class="hero-text"><pre class="ascii-logo" aria-hidden="true">${esc(LOGO)}</pre><h1>human knowledge. kept forever.</h1><p class="lead">the whole english wikipedia with its images. read it, and help to make it permanent on a public blockchain, where nobody can delete it.</p></div></section>
  <div class="find"><input type="search" autocomplete="off" placeholder="search ${num(state.articles)} pages: dinosaur, london, the beatles" aria-label="search all articles"></div>
  <div class="start"><a href="${esc(wikiPath(today.page))}"><strong>read</strong><span class="dim">free for everyone. works like the wikipedia you know.</span><span class="more">open an article</span></a><a href="/perm"><strong>PERM</strong><span class="dim">to PERM an article means to make it permanent, with your name under it.</span><span class="more">PERM an article</span></a><a href="/community"><strong>together</strong><span class="dim">see who keeps this knowledge safe, and which topic we finish next.</span><span class="more">meet the community</span></a></div>
  <div class="meter">${bar(kept, state.articles, 34)}<p>${kept ? `${num(kept)} of ${num(state.articles)} pages are permanent.` : 'nothing is permanent yet. the first article could be yours.'} <a href="/map">open the map</a></p></div>
  ${rule("today's article", '*')}
  <a class="feature" href="${esc(wikiPath(today.page))}">${picture(today.image)}<div><h2>${esc(today.title)}</h2><p>${cut(today.lead, 260)}</p><p class="dim small feature-by">${isPermanent(today.page) ? `made permanent by ${makers(today.page).map(esc).join(', ')}` : '[ ] not permanent yet'}</p></div></a>
  ${rule('find something you love', '/')}<div class="tiles">${tiles.join('')}<button data-random><strong>surprise me</strong><span class="dim small">open a random article</span></button><a href="/map"><strong>map of all articles</strong><span class="dim small">everything from A to Z</span></a></div>
  ${rule('hand in hand', '+')}<p class="lead2">nobody can keep all of wikipedia alone. together we can.</p>${circle()}
  <div class="acts2"><a class="btn btn--solid go" href="/perm">${STAR}join the circle</a><a class="btn go" href="/community">see what we finish next</a></div>
  ${rule('how it works')}
  <ol class="how"><li><span class="how-n">01</span><span><strong>one fixed edition.</strong> <span class="dim">a dated copy of wikipedia. each article becomes one or more pieces, and each piece has a fingerprint before anyone pays.</span></span></li><li><span class="how-n">02</span><span><strong>anyone can PERM an article.</strong> <span class="dim">you pay the network directly. only the exact bytes count, so a wrong or changed piece never shows up here.</span></span></li><li><span class="how-n">03</span><span><strong>your browser puts it together.</strong> <span class="dim">it loads the pieces of an article, checks every fingerprint and shows the page.</span></span></li></ol>`;
  void fillTicker();
  bindSearch($('.find', main));
}
