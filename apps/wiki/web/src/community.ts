import { wikiPath } from '../../shared/format';
import { PROJECT } from '../../shared/names';
import { titleOf } from '../../shared/pages';
import { api } from './api';
import { $$, bar, esc, heading, main, num, plural, rule, STAR, stillHere } from './dom';
import { go } from './router';
import { cardFace, choose, chosen, isPermanent, knownArticle, people, personPath, state, topics } from './state';

const FIGURE = ' o \n/|\\\n/ \\';
const figure = `<span class="fig" aria-hidden="true"><i></i><pre>${FIGURE}</pre><i></i></span>`;
const MOST = 23;

/** Everyone who helped, holding hands, with a free place at the end. */
export function circle(): string {
  const all = people();
  const shown = all
    .slice(0, MOST)
    .map(([name, kept]) => `<a href="${esc(personPath(name))}">${figure}<strong>${esc(name)}</strong><span class="dim small">${plural(kept.length, 'article')}</span></a>`)
    .join('');
  const more = all.length > MOST ? `<p class="dim">and ${num(all.length - MOST)} more.</p>` : '';
  return `<div class="circle">${shown}<a href="/perm" class="next">${figure}<strong>you?</strong><span class="dim small">${all.length ? 'join in' : 'be the first'}</span></a></div>${more}`;
}

export function showCommunity() {
  const all = people();
  const kept = state.permanent.length;
  const goals = topics.map((t) => {
    const open = t.articles.filter((a) => !isPermanent(a.page));
    const n = t.articles.length - open.length;
    const action = !open.length
      ? '<span>complete. thank you.</span>'
      : open.length <= 6
        ? `<button class="link" data-goal="${t.slug}">PERM the last ${open.length === 1 ? 'one' : open.length}</button>`
        : `<a href="/perm/${t.slug}">help with this topic</a>`;
    return `<div><strong>${t.name}</strong><span>${bar(n, t.articles.length)} ${n} of ${t.articles.length}</span>${action}</div>`;
  });
  main.innerHTML = `${heading('hand in hand', 'nobody can keep all of wikipedia alone. together we can. everyone here made a part of human knowledge permanent, on a blockchain that belongs to no one.')}${circle()}
  <div class="stats"><div><b>${num(all.length)}</b><span class="dim">${all.length === 1 ? 'person' : 'people'} in the circle</span></div><div><b>${num(kept)}</b><span class="dim">articles made permanent together</span></div><div><b>${num(state.articles - kept)}</b><span class="dim">pages still waiting for someone</span></div></div>
  <a class="btn btn--solid go" href="/perm">${STAR}join the circle</a>
  ${rule('what we finish next', '>')}<p class="dim goals-about">every topic is a goal we reach together.</p><div class="goals">${goals.join('')}</div>
  ${kept ? `${rule('just made permanent', '*')}<ul class="plain names">${state.permanent.slice(0, 12).map((k) => `<li><a href="${esc(wikiPath(k.page))}">${esc(titleOf(k.page))}</a><span class="dim">by ${k.by.map(esc).join(', ')}</span></li>`).join('')}</ul><p><a href="/latest">see everything that happened lately</a></p>` : ''}`;
  for (const b of $$('[data-goal]')) {
    b.onclick = () => {
      chosen.clear();
      for (const a of topics.find((t) => t.slug === b.dataset.goal)!.articles) if (!isPermanent(a.page)) choose(a.page, true);
      go('/perm/name');
    };
  }
}

export function showPerson(name: string) {
  const here = stillHere();
  const kept = people().find(([n]) => n === name)?.[1] ?? [];
  if (!kept.length) {
    main.innerHTML = '<div class="missing"><h1>nobody here</h1><p>there is no permanent article under this name yet.</p><a class="btn btn--solid go" href="/community">meet the community</a></div>';
    return;
  }
  const note = name === PROJECT ? '<p class="dim small">the name PERM is reserved for articles made permanent by the PERM project itself.</p>' : '';
  main.innerHTML = `<p class="crumbs small"><a href="/community">community</a></p><h1 class="title title--name">${esc(name)}</h1><p>made ${plural(kept.length, 'article')} permanent.</p>${note}<div class="cards cards--after"></div>`;
  const cards = $$('.cards')[0]!;
  for (const k of kept.slice(0, 60)) {
    const a = document.createElement('a');
    a.href = wikiPath(k.page);
    a.innerHTML = cardFace(knownArticle(k.page) ?? { title: titleOf(k.page), lead: '', image: null });
    cards.append(a);
    if (knownArticle(k.page)) continue;
    api.facts(k.page).then(
      (f) => here() && (a.innerHTML = cardFace(f)),
      () => {},
    );
  }
}

