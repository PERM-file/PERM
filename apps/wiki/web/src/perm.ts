import {
  checkAddress,
  declinedInWallet,
  findCoinWallets,
  formatCoins,
  isTaproot,
  loadAccount,
  loadPocket,
  newSecret,
  POCKET,
  secretHex,
  type Batch,
  type CoinWallet,
  type Pocket,
} from '@perm/inscribe';
import { pieceCount, wikiPath } from '../../shared/format';
import { ANONYMOUS, MAX_NAME, nameProblem, tidyName } from '../../shared/names';
import { MAX_ARTICLES, MAX_ORDER_ARTICLES, MAX_ORDER_PIECES, MAX_PIECES } from '../../shared/pages';
import { troubleOf } from '../../shared/trouble';
import { api, ApiError } from './api';
import { gallery } from './browse';
import { circle } from './community';
import { $, $$, download, esc, heading, main, num, plural, STAR, stillHere, store } from './dom';
import { backupName, backupText, batchOf, openJob, parseBackup, removeJob, reserve, saveJob, settle, writtenArticles, type Job, type Keep } from './jobs';
import { costOf, loadOrder, minutesOf, newOrder, roundsOf, saveOrder } from './order';
import { showRounds } from './order-page';
import { startPayment } from './payment';
import { closePocket, openPocket, qr } from './pocket';
import { go } from './router';
import { drawStopper as showStopper, type Stopper } from './stopper';
import { rememberWallet, summary } from './wallet';
import { about, choiceBar, choose, chosen, chosenPrice, dropPermanent, feeOf, isPermanent, ltc, measure, money, personPath, postageOf, refresh, state, topics } from './state';

/** Choose articles, name, payment, done. */

const signer = store('permwiki.name', '');
const keeper = store<Keep | null>('permwiki.keep', null);
let justHelp = false;

const STEPS = ['choose articles', 'your name', 'PERM', 'done'];
export const head = (step: number) =>
  heading('PERM an article', 'to PERM means to make permanent. choose articles, add your name, pay the network directly.') +
  `<ol class="steps">${STEPS.map((label, i) => `<li class="${step === i + 1 ? 'on' : step > i + 1 ? 'past' : ''}">${i ? '<span aria-hidden="true">--</span>' : ''}<span class="steps-item">[${step > i + 1 ? 'x' : i + 1}] ${label}</span></li>`).join('')}</ol>`;
/** Said before anybody pays. PERM holds no money, so it can't give any back. */
const RISKS = `<div class="risks"><p><strong>before you pay</strong></p><ul class="small"><li>PERM never holds your money. only you can get it back, with the key in your browser or your backup file. if both are gone, nobody can restore it.</li><li>you can take back what is not written yet, minus the network fee. fees already paid and pieces already written can't be returned.</li><li>check the address. what is sent to a wrong address is lost.</li><li>network fees can rise while you pay. then you can wait, or take back the rest.</li><li>if you pay through a bridge, the bridge handles that swap, and any refund for it.</li></ul></div>`;
const closed = () => (state.payments ? '' : '<p class="notice">PERM opens soon. you can already look around and choose, but nothing can be paid yet.</p>');

/** The first few titles, and how many more there are. */
export const listed = (articles: { title: string }[], most = 3) =>
  articles.slice(0, most).map((a) => a.title).join(', ') + (articles.length > most ? ` and ${articles.length - most} more` : '');

// --- 1: choose -----------------------------------------------------------------------------

/** Well-known articles nobody has made permanent, a different mix for every topic. */
function wanted() {
  const open = topics.map((t) => t.articles.filter((a) => !isPermanent(a.page)));
  const out: { page: string; size: number }[] = [];
  for (let i = 0; open.some((l) => l[i]); i++) for (const l of open) if (l[i]) out.push(l[i]!);
  return out;
}

export function showChoose(topic?: string) {
  dropPermanent();
  if (topic) justHelp = false;
  main.innerHTML = `${head(1)}${closed()}<div class="ways" role="group" aria-label="how do you want to choose?"><button data-way="love"><strong>choose what you love</strong><span class="dim small">search every article or browse topics, pick your favorites.</span></button><button data-way="help"><strong>just help</strong><span class="dim small">no favorite? say how many, we pick what matters to most people.</span></button><a href="/map"><strong>use the map</strong><span class="dim small">see everything at once and select an area.</span></a></div><div id="way"></div><p class="small dim backup-line">paid already? <button class="link" id="restore">continue with a backup file</button></p><input type="file" id="backup" accept=".json,application/json" hidden>`;
  const way = () => {
    for (const b of $$('.ways button')) b.setAttribute('aria-pressed', String((b.dataset.way === 'help') === justHelp));
    if (justHelp) help($('#way'));
    else gallery($('#way'), topic, true);
  };
  for (const b of $$('.ways button')) {
    b.onclick = () => {
      justHelp = b.dataset.way === 'help';
      way();
    };
  }
  const file = $<HTMLInputElement>('#backup');
  $('#restore').onclick = () => file.click();
  file.onchange = async () => {
    try {
      const job = parseBackup(await file.files![0]!.text());
      saveJob(job);
      go('/perm/pay');
    } catch (err) {
      $('.backup-line').textContent = `! ${(err as Error).message}`;
    }
  };
  way();
}

function help(el: HTMLElement) {
  const list = wanted();
  const fits = (n: number) => n <= list.length && list.slice(0, n).reduce((sum, a) => sum + pieceCount(a.size), 0) <= MAX_ORDER_PIECES;
  const amounts = [1, 5, 10, 25, 50, 100, 250, 500, 1_000].filter(fits);
  el.innerHTML = `<p class="ask">how many articles do you want to PERM?</p><div class="amounts">${amounts.map((n) => `<button data-n="${n}"><strong>${n}</strong><span class="dim small">${about(feeOf(list.slice(0, n).map((a) => a.size)))}</span></button>`).join('')}</div><p class="dim small ask">we pick well-known articles from every topic that nobody has PERM'd yet.</p><div class="pick" role="status"></div>`;
  const sync = () => {
    for (const b of $$('.amounts button', el)) {
      const n = Number(b.dataset.n);
      b.setAttribute('aria-pressed', String(chosen.size === n && list.slice(0, n).every((a) => chosen.has(a.page))));
    }
    $('.pick', el).innerHTML = choiceBar('choose a number to start.');
  };
  $('.amounts', el).onclick = (e) => {
    const n = Number((e.target as Element).closest<HTMLElement>('button')?.dataset.n);
    if (!n) return;
    chosen.clear();
    for (const a of list.slice(0, n)) choose(a.page, true);
    sync();
  };
  $('.pick', el).onclick = (e) => {
    if ((e.target as HTMLElement).dataset.do !== 'clear') return;
    chosen.clear();
    sync();
  };
  sync();
}

/** "about 40 minutes", "about 3 hours" */
export const duration = (minutes: number) => (minutes < 90 ? `about ${Math.ceil(minutes / 5) * 5} minutes` : `about ${Math.round(minutes / 60)} hours`);

// --- 2: name ---------------------------------------------------------------------------------

export function showName() {
  dropPermanent();
  if (!chosen.size) return go('/perm', true);
  main.innerHTML = `${head(2)}${closed()}<form class="pane"><label for="name"><strong>the name under your ${chosen.size === 1 ? 'article' : 'articles'}</strong></label><input class="name-in" id="name" maxlength="60" autocomplete="off" placeholder="your name, handle or project" value="${esc(signer.get())}"><p class="dim small">up to ${MAX_NAME} characters, no links. leave it empty to stay anonymous.</p><div class="sample"><p class="dim small">this is how it will look</p><p>${esc(listed([...chosen.values()]))}</p><p class="sig">made permanent by <span id="sample"></span></p></div><p class="err" id="problem" role="alert"></p><label class="check"><input type="checkbox" id="sure"><span>i understand that this name is public forever, can't be changed or deleted, and can be linked to the wallet that pays.</span></label><div class="bar-row"><a class="btn go" href="/perm">back</a><button class="btn btn--solid go">next: check and PERM</button></div></form>`;
  const input = $<HTMLInputElement>('#name');
  const sync = () => {
    $('#sample').textContent = tidyName(input.value) || ANONYMOUS;
    $('#problem').textContent = nameProblem(input.value) ?? '';
  };
  input.oninput = sync;
  sync();
  $('form.pane').onsubmit = (e) => {
    e.preventDefault();
    sync();
    if (nameProblem(input.value)) return input.focus();
    if (!$<HTMLInputElement>('#sure').checked) {
      $('#problem').textContent = 'please confirm the point below first.';
      return;
    }
    signer.set(tidyName(input.value));
    go('/perm/pay');
  };
}

// --- 3: pay -------------------------------------------------------------------------------------

export function showPay() {
  const order = loadOrder();
  if (order) return showRounds(order);
  const job = openJob();
  if (job) return void showPayment(job);
  if (!chosen.size) return go('/perm', true);
  void showOrder();
}

async function showOrder() {
  const here = stillHere();
  main.innerHTML = `${head(3)}<p class="status" role="status">measuring your articles</p>`;
  try {
    await measure();
  } catch (err) {
    if (here()) main.innerHTML = `${head(3)}<p class="err">! ${esc((err as Error).message)}</p><a class="btn go" href="/perm">back</a>`;
    return;
  }
  if (!here()) return;
  if (!chosen.size) return go('/perm', true);
  const { fee } = chosenPrice();
  const pieces = [...chosen.values()].reduce((n, c) => n + pieceCount(c.size!), 0);
  const kept = postageOf(pieces);
  const name = signer.get() || ANONYMOUS;
  const tooMany = chosen.size > MAX_ORDER_ARTICLES || pieces > MAX_ORDER_PIECES;
  const large = !tooMany && (chosen.size > MAX_ARTICLES || pieces > MAX_PIECES);
  const items = [...chosen].map(([page, c]) => ({ page, title: c.title, size: c.size! }));
  const them = chosen.size === 1 ? 'it' : 'them';
  const keeps: [Keep, string, string][] = [
    ['own', 'my own wallet', 'a litecoin wallet that shows inscriptions.'],
    ['other', 'another address', 'a gift, or a wallet you only want to send to.'],
    ['pocket', `my ${POCKET.name}`, `no litecoin wallet? your ${POCKET.name} keeps it, and your solana wallet or a backup file opens it. you can move everything to a wallet later.`],
    ...(state.sponsor ? [['perm', 'PERM keeps it, i just sponsor', "the inscription goes to PERM's wallet. your name still stands under the article."] satisfies [Keep, string, string]] : []),
  ];
  main.innerHTML = `${head(3)}${closed()}<div class="pane"><dl class="kv"><dt>you PERM</dt><dd>${esc(listed([...chosen.values()], 25))}</dd><dt>your name</dt><dd><strong>${esc(name)}</strong></dd><dt>pieces</dt><dd>${pieces}. ${pieces > chosen.size ? 'long articles are split into pieces. ' : ''}each piece is one inscription, a file written into the blockchain.</dd><dt>network fee</dt><dd>${ltc(fee)}, ${about(fee)}</dd><dt id="kept-label"></dt><dd id="kept"></dd><dt>PERM fee</dt><dd>none</dd>${large ? `<dt>how it runs</dt><dd>this is a large order, so it is written in ${roundsOf(items).length} rounds, one after the other. you pay from your ${POCKET.name}: fill it once, then every round pays itself. it takes ${duration(minutesOf(items))} or longer, and you can pause at any time.</dd>` : ''}</dl>
  ${tooMany ? `<p class="err">! this is too much for one order: at most ${num(MAX_ORDER_ARTICLES)} articles or ${num(MAX_ORDER_PIECES)} pieces, you have ${num(chosen.size)} and ${num(pieces)}. please go back and choose fewer.</p>` : ''}
  <fieldset class="keep"><legend>who keeps the ${pieces === 1 ? 'inscription' : 'inscriptions'}?</legend>${keeps.map(([id, label, note]) => `<label class="check"><input type="radio" name="keep" value="${id}"><span><strong>${label}</strong><br><span class="dim small">${note}</span></span></label>`).join('')}</fieldset>
  <div id="enter"><label class="field"><span class="small" id="address-label"></span><input id="address" type="text" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="ltc1p…"></label><p class="small wallets" id="wallets"></p></div><div id="pocket"></div><p class="small err" id="problem" role="alert"></p>
  ${RISKS}
  <label class="check"><input type="checkbox" id="forever"><span>i understand the risks above, and that this can't be undone: the articles and my name stay on the blockchain forever.</span></label>
  <div class="bar-row"><a class="btn go" href="/perm/name">back</a><button class="btn btn--solid go" id="start">${STAR}PERM ${them} now</button></div></div>`;
  const its = pieces === 1 ? 'it' : 'them';
  const input = $<HTMLInputElement>('#address');
  const start = $<HTMLButtonElement>('#start');
  const problem = $('#problem');
  if (large) start.textContent = `next: fill your ${POCKET.name}`;
  if (!state.payments) start.textContent = 'opens soon';
  let wallet: CoinWallet | null = null;

  // A connected wallet has answered who keeps them, until somebody chooses otherwise.
  const account = loadAccount();
  const usual: Keep = account?.kind === 'solana' ? 'pocket' : 'own';
  let keep: Keep = keeps.some(([id]) => id === keeper.get()) ? keeper.get()! : usual;
  if (keep === 'own' && account?.kind === 'litecoin' && !account.viewing) input.value = account.address;
  let pocket: Pocket | null = null;
  const typed = () => keep === 'own' || keep === 'other';
  const destination = () => (keep === 'perm' ? state.sponsor! : keep === 'pocket' ? (pocket?.keep ?? '') : input.value.trim());

  const choice = () => {
    for (const r of $$<HTMLInputElement>('[name=keep]')) r.checked = r.value === keep;
    $('#enter').hidden = !typed();
    $('#address-label').textContent = keep === 'own' ? `your litecoin address. ${its === 'it' ? 'the inscription is' : 'the inscriptions are'} sent here${large ? '' : ', and your money if you change your mind'}.` : `the litecoin address that receives ${its}. your money never goes there.`;
    $('#wallets').hidden = keep !== 'own';
    const [label, where] = {
      own: ['stays yours', `sent to your own address with your ${plural(pieces, 'inscription')}`],
      pocket: ['stays yours', `kept in your ${POCKET.name} with your ${plural(pieces, 'inscription')}`],
      other: ['given away', `sent to that address with the ${plural(pieces, 'inscription')}`],
      perm: ['given to PERM', `sent to PERM's wallet with the ${plural(pieces, 'inscription')}, as a gift to the project`],
    }[keep] as [string, string];
    $('#kept-label').textContent = label;
    $('#kept').textContent = `${ltc(kept)}, ${about(kept)}, ${where}`;
    if (keep === 'pocket') {
      openPocket($('#pocket'), {
        onlyOpen: true,
        onPocket: (p) => {
          pocket = p;
          check();
        },
      });
    } else {
      closePocket();
      $('#pocket').innerHTML = '';
    }
    check();
  };

  const check = () => {
    const address = destination();
    problem.textContent = '';
    start.disabled = !state.payments || tooMany || !address || !$<HTMLInputElement>('#forever').checked;
    if (!address) return;
    try {
      checkAddress('litecoin', address);
      if (!isTaproot('litecoin', address)) {
        problem.textContent = '! this is not a taproot address (ltc1p…). a wallet without ordinals support may spend your inscriptions by accident.';
      }
    } catch (err) {
      problem.textContent = `! ${(err as Error).message}`;
      start.disabled = true;
    }
  };
  input.oninput = check;
  $('#forever').onchange = check;
  for (const r of $$<HTMLInputElement>('[name=keep]')) {
    r.onchange = () => {
      // An address typed for one choice is not meant for the other.
      if (typed() && (r.value === 'own' || r.value === 'other')) input.value = '';
      keep = r.value as Keep;
      keeper.set(keep);
      choice();
    };
  }
  choice();
  const wallets = findCoinWallets('litecoin');
  if (wallets.length) {
    $('#wallets').innerHTML = `<span class="dim">or fill it from </span>${wallets.map((w, i) => `<button class="btn btn--inline" data-w="${i}">${esc(w.name.toLowerCase())}</button>`).join('')}`;
    $('#wallets').onclick = async (e) => {
      const w = wallets[Number((e.target as HTMLElement).dataset.w ?? -1)];
      if (!w) return;
      try {
        const a = await w.addresses();
        input.value = a.ordinals ?? a.payment ?? '';
        wallet = w;
        check();
      } catch (err) {
        problem.textContent = declinedInWallet(err) ? 'you declined in your wallet. nothing was shared.' : `! ${(err as Error).message}`;
      }
    };
  }
  start.onclick = async () => {
    start.disabled = true;
    if (large) {
      try {
        const { feeRate } = await api.conditions();
        if (!here()) return;
        const order = newOrder({ edition: state.edition, by: signer.get(), destination: destination(), keep, feeRate, items });
        if (!saveOrder(order)) throw new Error('your browser does not keep this order. free some space or leave private browsing, then try again.');
        return showRounds(order);
      } catch (err) {
        if (!here()) return;
        check();
        return void (problem.textContent = `! ${(err as Error).message}`);
      }
    }
    start.textContent = chosen.size > 10 ? 'preparing your articles' : 'preparing your payment';
    let token: string | undefined;
    try {
      const [hold, conditions] = await Promise.all([reserve([...chosen.keys()], (n) => {
        if (chosen.size > 10 && here()) start.textContent = `preparing your articles, ${n} of ${chosen.size}`;
      }), api.conditions()]);
      token = hold!.token;
      const draft = {
        edition: state.edition,
        articles: hold!.articles.map((a) => ({ page: a.page, title: chosen.get(a.page)!.title, pieces: a.pieces })),
        by: signer.get(),
        destination: destination(),
        keep,
        // Only the visitor's own address gets money back. Without one, the page asks when it is needed.
        refund: keep === 'own' ? destination() : loadPocket()?.backedUp ? loadPocket()!.address : '',
        feeRate: conditions.feeRate,
        secret: secretHex({ secret: newSecret() }),
      };
      const batch = await batchOf(draft);
      const count = batch.plans.length;
      const job: Job = {
        v: 1,
        app: 'permwiki',
        ...draft,
        address: batch.address,
        amount: batch.amount.toString(),
        hold: hold!.token,
        createdAt: new Date().toISOString(),
        sent: Array<null>(count).fill(null),
        recorded: Array<boolean>(count).fill(false),
      };
      const safe = saveJob(job);
      if (here()) void showPayment(job, { batch, wallet, safe });
    } catch (err) {
      if (token) void api.release(token).catch(() => {});
      if (!here()) return;
      start.innerHTML = `${STAR}PERM ${them} now`;
      check();
      problem.textContent = `! ${(err as Error).message}`;
    }
  };
}

const POLL_MS = 8_000;
const SAFE = 'to be safe, save the backup file before you pay. with it you can finish on any device, or get your money back.';

async function showPayment(job: Job, ready?: { batch: Batch; wallet: CoinWallet | null; safe: boolean }) {
  const here = stillHere();
  main.innerHTML = `${head(3)}<p class="status" role="status">loading your payment</p>`;
  let batch: Batch;
  try {
    batch = ready?.batch ?? (await batchOf(job));
  } catch (err) {
    if (!here()) return;
    main.innerHTML = `${head(3)}<div class="pane"><p class="err">! ${esc((err as Error).message)}</p><p class="dim small">your payment is safe: the key is in this browser and in your backup file.</p><div class="bar-row"><button class="btn" id="save">save the backup file</button><button class="btn btn--solid go" id="again">try again</button></div></div>`;
    $('#save').onclick = () => download(backupName(job), new Blob([backupText(job)], { type: 'application/json' }));
    $('#again').onclick = () => go('/perm/pay', true);
    return;
  }
  if (!here()) return;

  const payment = startPayment(job, batch, () => {
    if (here() && drawn) draw();
  });
  const { progress } = payment;
  const wallets = findCoinWallets('litecoin');
  if (ready?.wallet) wallets.sort((a) => (a.id === ready.wallet!.id ? -1 : 1));
  const count = batch.plans.length;
  const titles = listed(job.articles);
  /** Something to say about a button that was pressed. */
  let trouble = '';
  /** What stops the order right now, and for how many rounds. */
  let stopper: Stopper | null = null;
  let failed = 0;
  let drawn = '';
  let asked = 0n;
  /** Money back was asked for, and an address is needed first. */
  let backTo = false;
  let way: 'litecoin' | 'pocket' = job.pocketTx || job.keep === 'pocket' || loadPocket()?.backedUp ? 'pocket' : 'litecoin';

  const draw = () => {
    const view = progress.stage === 'waiting' ? 'waiting' : 'writing';
    if (drawn !== view) {
      drawn = view;
      if (view === 'waiting') drawWaiting();
      else drawWriting();
    }
    $('#trouble').textContent = trouble && `! ${trouble}`;
    drawStopper();
    drawRest();
    if (view === 'waiting') {
      const part = progress.received > 0n && progress.missing > 0n;
      $('#state').textContent = part
        ? `${formatCoins(progress.received)} LTC arrived, ${formatCoins(progress.missing)} LTC are still missing.`
        : job.pocketTx
          ? `paid from your ${POCKET.name}. it arrives in a moment.`
          : 'waiting for your payment. this page notices it by itself.';
      if (progress.missing > 0n && asked !== progress.missing) {
        asked = progress.missing;
        drawBox(asked);
      }
      $('#send').textContent = part ? 'send the rest, from any litecoin wallet or exchange.' : 'send exactly this amount, from any litecoin wallet or exchange.';
      $('#refund').hidden = progress.received === 0n;
      $('#cancel').hidden = progress.received > 0n;
    } else {
      const share = progress.written / count;
      $('#share').textContent = `${progress.written} of ${count}`;
      $$('.person').forEach((p, i) => p.classList.toggle('person--on', i < Math.ceil(share * 12)));
      $('#state').textContent = progress.waitingForBlock
        ? `${progress.written ? 'the first piece is on its way. the others follow' : 'your payment arrived. writing starts'} after the next block, usually within a few minutes.`
        : 'your payment arrived. writing your articles into the blockchain.';
      // The box below says it better.
      if (stopper) $('#state').textContent = '';
      const offer = !!stopper && (stopper.trouble.stuck || failed >= 3) && !job.back;
      $('#stop').hidden = !offer;
      if (!offer) $('#sure').hidden = true;
    }
  };

  /** What to send now: everything at first, the rest after a part has arrived. */
  function drawBox(amount: bigint) {
    const text = formatCoins(amount);
    $('#pay-box').innerHTML = `${qr(`litecoin:${job.address}?amount=${text}`)}<div class="pay-fields"><p><span class="dim small">amount</span><br><strong>${text} LTC</strong> <span class="dim">(${esc(money(amount))})</span> <button class="link small" data-copy="${text}">copy</button></p><p><span class="dim small">to this one-time address</span><br><span class="addr">${esc(job.address)}</span> <button class="link small" data-copy="${esc(job.address)}">copy</button></p>${wallets.length ? `<p>${wallets.map((w, i) => `<button class="btn btn--solid go" data-w="${i}">pay with ${esc(w.name)}</button>`).join(' ')}</p>` : ''}</div>`;
    for (const b of $$('[data-copy]')) {
      b.onclick = async () => {
        await navigator.clipboard.writeText(b.dataset.copy!).then(
          () => (b.textContent = 'copied'),
          () => (b.textContent = 'please select and copy it'),
        );
      };
    }
    for (const b of $$('[data-w]')) {
      b.onclick = async () => {
        try {
          await wallets[Number(b.dataset.w)]!.send(job.address, progress.missing);
          trouble = '';
        } catch (err) {
          trouble = declinedInWallet(err) ? 'you declined in your wallet. nothing was paid.' : (err as Error).message;
        }
        if (here()) draw();
      };
    }
  }

  /** What went wrong, where the money is and what to do, with a code that is also in the server's log. */
  function drawStopper() {
    const writing = progress.stage === 'writing';
    const safe = writing
      ? 'what is written stays yours. the rest is safe: only you can move it.'
      : progress.received > 0n
        ? 'it is at your payment address. only you can move it.'
        : 'nothing was paid yet.';
    showStopper($('#stopper'), stopper, safe, details);
  }

  /** For the project, to find out what happened. Never the key or the backup. */
  const details = () =>
    [
      `code: ${stopper?.trouble.code}`,
      `since: ${stopper?.since}`,
      `step: ${progress.stage}, ${progress.written} of ${count} pieces written, ${failed} tries`,
      `payment address: ${job.address}`,
      ...(job.split ? [`split: ${job.split.txid}`] : []),
      `edition: ${job.edition}, fee rate ${job.feeRate}`,
      `answer: ${stopper?.raw}`,
    ].join('\n');

  /** Ask where money should go that is not needed. */
  function drawRest() {
    const el = $('#rest');
    const wanted = progress.rest > 0n || backTo;
    if (!wanted) return void (el.innerHTML = '');
    if (el.firstChild) return;
    el.innerHTML = `<form class="pocket-part"><p>${progress.rest > 0n && !backTo ? `<strong>${formatCoins(progress.rest)} LTC more than needed arrived.</strong> where should ${progress.stage === 'waiting' ? 'the rest go? we write your articles right after' : 'it go'}?` : '<strong>where should your money go?</strong>'}</p><label class="field"><span class="small">a litecoin address of your own</span><input type="text" id="rest-to" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="ltc1…"></label><button class="btn btn--solid go">send it there</button></form>`;
    $('form', el).onsubmit = (e) => {
      e.preventDefault();
      try {
        payment.sendBackTo($<HTMLInputElement>('#rest-to').value);
      } catch (err) {
        $('#trouble').textContent = `! ${(err as Error).message}`;
        return;
      }
      trouble = '';
      progress.rest = 0n;
      const refund = backTo;
      backTo = false;
      draw();
      if (refund) void giveBack();
    };
  }

  async function giveBack() {
    if (job.refund === '') {
      backTo = true;
      return draw();
    }
    stopped = true;
    try {
      const { txid, pieces } = await payment.giveUp();
      if (!here()) return;
      if (pieces < count) {
        // Some pieces are on chain: finish recording them, then show what was made.
        stopped = false;
        stopper = null;
        failed = 0;
        draw();
        return void loop();
      }
      closePocket();
      main.innerHTML = `${head(3)}<div class="pane"><p>[x] your money is on its way back to ${esc(job.refund ?? job.destination)}, minus the network fee.</p><p class="small addr">${esc(txid)}</p><a class="btn go" href="/perm">back to choosing</a></div>`;
    } catch (err) {
      trouble = err instanceof ApiError ? `your money could not be sent back yet: ${troubleOf(err.message, err.status).what} please try again in a few minutes.` : (err as Error).message;
      stopped = false;
      draw();
      void loop();
    }
  }

  function drawWay() {
    for (const b of $$('[data-way]')) b.setAttribute('aria-pressed', String(b.dataset.way === way));
    $('#by-hand').hidden = way !== 'litecoin';
    $('#pocket').hidden = way !== 'pocket';
    // The pocket has a backup of its own; this one is only about the minutes until everything is written.
    if (way === 'pocket' && !(ready && !ready.safe)) $('#safe').textContent = 'please keep this page open until it is done. to be able to finish on another device, save a backup file of this payment.';
    else if (!(ready && !ready.safe)) $('#safe').textContent = SAFE;
    if (way !== 'pocket') return closePocket();
    openPocket($('#pocket'), {
      pay: {
        label: `pay from your ${POCKET.name}`,
        amount: () => progress.missing,
        paid: () => !!job.pocketTx,
        run: async (pocket) => {
          await payment.fromPocket(pocket);
          if (here()) draw();
        },
      },
    });
  }

  function drawWaiting() {
    main.innerHTML = `${head(3)}<div class="pane"><p>to make ${esc(titles)} permanent:</p>
    <div class="ways ways--two" role="group" aria-label="how do you want to pay?"><button data-way="litecoin"><strong>i have litecoin</strong><span class="dim small">pay from any litecoin wallet or exchange.</span></button><button data-way="pocket"><strong>i have SOL or something else</strong><span class="dim small">fill a small litecoin ${POCKET.name} once, then pay with one click.</span></button></div>
    <p class="small"><button class="link" data-guide="pocket">how does this work?</button></p>
    <div id="by-hand"><p id="send"></p><div class="pay-box" id="pay-box"></div></div><div id="pocket"></div><div id="rest"></div>
    <p id="state" role="status"></p><div id="stopper" role="alert"></div><p class="err small" id="trouble" role="alert"></p>
    <p class="small" id="safe">${ready && !ready.safe ? '<strong>your browser does not keep this payment. save the backup file before you pay.</strong>' : SAFE}</p>
    <div class="bar-row"><button class="btn" id="save">save the backup file</button><button class="btn" id="cancel">cancel</button><button class="btn" id="refund" hidden>send my money back</button></div></div>`;
    $('#save').onclick = () => download(backupName(job), new Blob([backupText(job)], { type: 'application/json' }));
    for (const b of $$('[data-way]')) {
      b.onclick = () => {
        way = b.dataset.way as typeof way;
        drawWay();
      };
    }
    drawWay();
    $('#cancel').onclick = async () => {
      // Look once more, so a payment that just arrived is not forgotten.
      const paid = await api.payments(job.address).catch(() => null);
      if (!here()) return;
      if (!paid || paid.length || job.pocketTx) {
        trouble = paid?.length ? '' : paid ? `your ${POCKET.name} has paid already. wait until it arrives, then you can get it back.` : 'the network could not be asked whether you paid already. please try again.';
        return draw();
      }
      removeJob(job.address);
      void api.release(job.hold).catch(() => {});
      go('/perm');
    };
    $('#refund').onclick = giveBack;
  }

  function drawWriting() {
    closePocket();
    const people = Array.from({ length: 12 }, () => '<pre class="person"> o \n/|\\\n/ \\</pre>').join('');
    main.innerHTML = `${head(3)}<div class="pane"><div class="progress"><p class="progress-label">pieces written <strong id="share"></strong></p><div class="progress-people" aria-hidden="true">${people}</div></div><p id="state" role="status"></p><div id="stopper" role="alert"></div><div id="rest"></div><p class="err small" id="trouble" role="alert"></p><p class="dim small">please keep this page open. if you close it, come back later and it goes on where it stopped.</p><div class="bar-row"><button class="btn" id="save">save the backup file</button><button class="btn" id="stop" hidden>stop and take back the rest</button></div><div id="sure" hidden><p class="small">the pieces that are written stay. the money for all others goes back to you, minus the network fee, and unfinished articles are open for others again. this can't be undone.</p><button class="btn btn--solid go" id="stop-now">yes, send the rest back</button></div></div>`;
    $('#stop').onclick = () => ($('#sure').hidden = !$('#sure').hidden);
    $('#stop-now').onclick = giveBack;
    $('#save').onclick = () => download(backupName(job), new Blob([backupText(job)], { type: 'application/json' }));
  }

  let stopped = false;
  const loop = async () => {
    while (here() && !stopped) {
      try {
        const done = await payment.step();
        trouble = '';
        stopper = null;
        failed = 0;
        if (done) {
          await refresh().catch(() => {});
          if (here()) jobDone(job, batch.plans.reduce((n, p, i) => n + (job.sent[i] ? p.body.length : 0), 0));
          return;
        }
      } catch (err) {
        const raw = (err as Error).message;
        const found = troubleOf(raw, err instanceof ApiError ? err.status : null);
        failed++;
        if (found.code === 'BLOCK') progress.waitingForBlock = true;
        // One missed answer is normal. Say something when it happens twice, or won't pass by itself.
        if (found.stuck || (failed > 1 && found.code !== 'BLOCK')) {
          stopper = { trouble: found, raw, since: stopper?.trouble.code === found.code ? stopper.since : new Date().toISOString() };
        }
      }
      if (!here() || stopped) return;
      draw();
      await new Promise((r) => setTimeout(r, POLL_MS));
    }
  };
  draw();
  void loop();
}

// --- 4: done -----------------------------------------------------------------------------------------

export interface Result {
  by: string;
  keep: Keep;
  /** Where the inscriptions went. */
  destination: string;
  /** A payment address: gives the star to people without a name who gave everything away. */
  address: string;
  articles: { page: string; title: string }[];
  bytes: number;
  txid: string;
  /** Anything else to say, as text. */
  note: string;
  /** One look at the network. */
  settle: () => Promise<'settled' | 'waiting' | 'lost'>;
}

function jobDone(job: Job, bytes: number) {
  const articles = writtenArticles(job);
  if (!articles.length) return showStopped(job);
  showDone({
    by: job.by,
    keep: job.keep ?? 'own',
    destination: job.destination,
    address: job.address,
    articles,
    bytes,
    txid: job.sent.find((t) => t !== null)!,
    note: job.back ? `you stopped this order early. the money for ${plural(job.returned!.length, 'piece')} went back to ${job.refund || job.destination}: ${job.back.txid}` : '',
    settle: async () => {
      const settled = await settle(job).catch(() => false);
      return settled ? 'settled' : job.done ? 'waiting' : 'lost';
    },
  });
}

export function showDone(r: Result) {
  const here = stillHere();
  const { articles, bytes } = r;
  const one = articles.length === 1;
  const first = articles[0]!;
  const name = r.by || ANONYMOUS;
  /** Sent to a wallet of the visitor, not to somebody else's. */
  const mine = r.keep !== 'other' && r.keep !== 'perm';
  const where = { pocket: `kept in <a href="/pocket">your ${POCKET.name}</a>. you can move ${one ? 'it' : 'them'} to any wallet later.`, perm: "kept in PERM's wallet. thank you for sponsoring.", own: '', other: '' }[r.keep];
  const shown = articles.slice(0, 30);
  chosen.clear();
  main.innerHTML = `${head(4)}<div class="pane"><p>[x] done. ${one ? 'this article was' : 'these articles were'} made permanent by</p><p class="sig sig--big">${esc(name)}</p><p>${shown.map((a) => `<a href="${esc(wikiPath(a.page))}">${esc(a.title)}</a>`).join(', ')}${articles.length > shown.length ? ` and ${num(articles.length - shown.length)} more` : ''}</p><p class="small" id="settled" role="status">written. the network puts it in a block now, usually within a few minutes. you don't need to wait here.</p>${r.note ? `<p class="small addr">${esc(r.note)}</p>` : ''}${where ? `<p class="small">${where}</p>` : ''}<p>together we made ${plural(state.permanent.length, 'article')} permanent. thank you for helping.</p><div class="bar-row"><a class="btn go" href="${esc(wikiPath(first.page))}">open the article</a><a class="btn go" href="${esc(personPath(name))}">see everything by ${esc(name)}</a></div></div><section class="share" id="share-cards"></section>${circle()}`;
  if (r.keep === 'own') rememberWallet(r.destination);
  void watchBlock(r.settle, here);
  // Loaded only now: most visitors never need the typeface and the drawing.
  void Promise.all([import('./share'), mine ? api.wallet(r.destination).catch(() => null) : null])
    .then(([{ shareCards }, wallet]) =>
      here()
        ? shareCards(
            $('#share-cards'),
            { by: r.by, address: mine ? r.destination : r.address, given: !mine, articles, bytes, txid: r.txid, wallet: wallet && summary(wallet) },
            {
              title: 'show that you are part of it',
              about: `choose a card and post it. the star on it is yours.${mine ? ' you find your cards again in <a href="/wallet">my wallet</a>.' : ''}`,
              justNow: true,
            },
          )
        : undefined,
    )
    .catch(() => {});
}

/** Stopped before a single article was complete. */
function showStopped(job: Job) {
  chosen.clear();
  main.innerHTML = `${head(3)}<div class="pane"><p>[x] this order was stopped. the money for ${plural(job.returned!.length, 'piece')} is on its way back to ${esc(job.refund || job.destination)}, minus the network fee.</p><p class="small addr">${esc(job.back!.txid)}</p><p class="small">${plural(job.sent.filter(Boolean).length, 'piece')} had been written and stay on the blockchain. no article is complete yet; anyone can finish it.</p><a class="btn go" href="/perm">back to choosing</a></div>`;
}

async function watchBlock(look: Result['settle'], here: () => boolean) {
  while (here()) {
    const found = await look();
    if (!here()) return;
    if (found === 'settled') $('#settled').textContent = '[x] in the blockchain, confirmed by the network.';
    if (found === 'lost') $('#settled').innerHTML = 'the network lost a piece. <a href="/perm/pay">write it again</a>, it costs nothing.';
    if (found !== 'waiting') return;
    await new Promise((r) => setTimeout(r, POLL_MS));
  }
}

/** A line on every page while a payment is not finished. */
export function resumeLine(path: string) {
  const line = $('#resume');
  const order = loadOrder();
  const job = openJob();
  line.hidden = !(order || job) || path === '/perm/pay';
  if (order) return void (line.innerHTML = `your order of ${plural(order.items.length, 'article')} is not finished${order.started ? ', and goes on only while its page is open' : ''}. <a href="/perm/pay">continue</a>`);
  if (job) line.innerHTML = `your payment for ${esc(listed(job.articles))} is not finished. <a href="/perm/pay">continue</a>`;
}
