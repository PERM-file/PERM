import { encode as qrEncode } from 'uqr';
import {
  checkAddress,
  declinedInWallet,
  findCoinWallets,
  formatCoins,
  isTaproot,
  newSecret,
  secretHex,
  type Batch,
  type CoinWallet,
} from '@perm/inscribe';
import { pieceCount, wikiPath } from '../../shared/format';
import { ANONYMOUS, MAX_NAME, nameProblem, tidyName } from '../../shared/names';
import { MAX_ARTICLES, MAX_PIECES } from '../../shared/pages';
import { api, ApiError } from './api';
import { gallery } from './browse';
import { circle } from './community';
import { $, $$, download, esc, heading, main, plural, STAR, stillHere, store } from './dom';
import { backupName, backupText, batchOf, openJob, parseBackup, removeJob, saveJob, settle, type Job } from './jobs';
import { startPayment } from './payment';
import { go } from './router';
import { myWallet, summary } from './wallet';
import { about, choiceBar, choose, chosen, chosenPrice, dropPermanent, feeOf, isPermanent, ltc, measure, money, personPath, postageOf, refresh, state, topics } from './state';

/** Choose articles, name, payment, done. */

const signer = store('permwiki.name', '');
let justHelp = false;

const STEPS = ['choose articles', 'your name', 'PERM', 'done'];
const head = (step: number) =>
  heading('PERM an article', 'to PERM means to make permanent. choose articles, add your name, pay the network directly.') +
  `<ol class="steps">${STEPS.map((label, i) => `<li class="${step === i + 1 ? 'on' : step > i + 1 ? 'past' : ''}">${i ? '<span aria-hidden="true">--</span>' : ''}<span class="steps-item">[${step > i + 1 ? 'x' : i + 1}] ${label}</span></li>`).join('')}</ol>`;
const closed = () => (state.payments ? '' : '<p class="notice">PERM opens soon. you can already look around and choose, but nothing can be paid yet.</p>');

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
  const amounts = [1, 5, 10, 25].filter((n) => n <= list.length);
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
    // Long articles come in several pieces: stay within what one payment can carry.
    let pieces = 0;
    for (const a of list.slice(0, n)) {
      pieces += pieceCount(a.size);
      if (pieces <= MAX_PIECES) choose(a.page, true);
    }
    sync();
  };
  $('.pick', el).onclick = (e) => {
    if ((e.target as HTMLElement).dataset.do !== 'clear') return;
    chosen.clear();
    sync();
  };
  sync();
}

// --- 2: name ---------------------------------------------------------------------------------

export function showName() {
  dropPermanent();
  if (!chosen.size) return go('/perm', true);
  const titles = [...chosen.values()].map((c) => c.title);
  main.innerHTML = `${head(2)}${closed()}<form class="pane"><label for="name"><strong>the name under your ${chosen.size === 1 ? 'article' : 'articles'}</strong></label><input class="name-in" id="name" maxlength="60" autocomplete="off" placeholder="your name, handle or project" value="${esc(signer.get())}"><p class="dim small">up to ${MAX_NAME} characters, no links. leave it empty to stay anonymous.</p><div class="sample"><p class="dim small">this is how it will look</p><p>${esc(titles.slice(0, 3).join(', '))}${titles.length > 3 ? ` and ${titles.length - 3} more` : ''}</p><p class="sig">made permanent by <span id="sample"></span></p></div><p class="err" id="problem" role="alert"></p><label class="check"><input type="checkbox" id="sure"><span>i understand that this name is public forever, can't be changed or deleted, and can be linked to the wallet that pays.</span></label><div class="bar-row"><a class="btn go" href="/perm">back</a><button class="btn btn--solid go">next: check and PERM</button></div></form>`;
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
  const tooMany = chosen.size > MAX_ARTICLES || pieces > MAX_PIECES;
  const them = chosen.size === 1 ? 'it' : 'them';
  main.innerHTML = `${head(3)}${closed()}<div class="pane"><dl class="kv"><dt>you PERM</dt><dd>${esc([...chosen.values()].map((c) => c.title).join(', '))}</dd><dt>your name</dt><dd><strong>${esc(name)}</strong></dd><dt>network fee</dt><dd>${ltc(fee)}, ${about(fee)}</dd><dt>stays yours</dt><dd>${ltc(kept)}, ${about(kept)}, sent to your own address with your ${plural(pieces, 'inscription')}</dd><dt>PERM fee</dt><dd>none</dd></dl>
  ${tooMany ? `<p class="err">! this is too much for one payment: at most ${MAX_ARTICLES} articles or ${MAX_PIECES} pieces at once, you have ${chosen.size} and ${pieces}.</p>` : ''}
  <label class="field"><span class="small">your litecoin address. your inscriptions are sent here, and your money if you change your mind.</span><input id="address" type="text" autocomplete="off" spellcheck="false" placeholder="ltc1p…"></label><p class="small wallets" id="wallets"></p><p class="small err" id="problem" role="alert"></p>
  <label class="check"><input type="checkbox" id="forever"><span>i understand that this can't be undone: the articles and my name stay on the blockchain forever.</span></label>
  <div class="bar-row"><a class="btn go" href="/perm/name">back</a><button class="btn btn--solid go" id="start">${STAR}PERM ${them} now</button></div></div>`;
  const input = $<HTMLInputElement>('#address');
  const start = $<HTMLButtonElement>('#start');
  const problem = $('#problem');
  if (!state.payments) start.textContent = 'opens soon';
  let wallet: CoinWallet | null = null;

  const check = () => {
    const address = input.value.trim();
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
  check();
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
    start.textContent = 'preparing your payment';
    let token: string | undefined;
    try {
      const [hold, conditions] = await Promise.all([api.hold([...chosen.keys()]), api.conditions()]);
      token = hold.token;
      const draft = {
        edition: state.edition,
        articles: hold.articles.map((a) => ({ page: a.page, title: chosen.get(a.page)!.title, pieces: a.pieces })),
        by: signer.get(),
        destination: input.value.trim(),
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
        hold: hold.token,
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

function qr(text: string) {
  const { data, size } = qrEncode(text, { ecc: 'M', border: 3 });
  const path = data.flatMap((row, y) => row.flatMap((on, x) => (on ? [`M${x} ${y}h1v1h-1z`] : []))).join('');
  return `<svg class="qr" viewBox="0 0 ${size} ${size}" role="img" aria-label="qr code of the payment address"><rect class="qr-bg" width="${size}" height="${size}"/><path class="qr-fg" d="${path}"/></svg>`;
}

const POLL_MS = 8_000;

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

  const payment = startPayment(job, batch);
  const { progress } = payment;
  const wallets = findCoinWallets('litecoin');
  if (ready?.wallet) wallets.sort((a) => (a.id === ready.wallet!.id ? -1 : 1));
  const count = batch.plans.length;
  const titles = job.articles.map((a) => a.title).join(', ');
  let trouble = '';
  let drawn = '';
  let asked = 0n;

  const draw = () => {
    const view = progress.stage === 'waiting' ? 'waiting' : 'writing';
    if (drawn !== view) {
      drawn = view;
      if (view === 'waiting') drawWaiting();
      else drawWriting();
    }
    $('#trouble').textContent = trouble && `! ${trouble}`;
    if (view === 'waiting') {
      const part = progress.received > 0n && progress.missing > 0n;
      $('#state').textContent = part
        ? `${formatCoins(progress.received)} LTC arrived, ${formatCoins(progress.missing)} LTC are still missing.`
        : 'waiting for your payment. this page notices it by itself.';
      if (progress.missing > 0n && asked !== progress.missing) {
        asked = progress.missing;
        drawBox(asked);
      }
      $('#send').textContent = part ? 'send the rest' : 'send exactly this amount';
      $('#refund').hidden = progress.received === 0n;
      $('#cancel').hidden = progress.received > 0n;
    } else {
      const share = progress.written / count;
      $('#share').textContent = `${progress.written} of ${count}`;
      $$('.person').forEach((p, i) => p.classList.toggle('person--on', i < Math.ceil(share * 12)));
      $('#state').textContent = progress.waitingForBlock && progress.written
        ? 'the first piece is on its way. the others follow after the next block, usually within a few minutes.'
        : 'your payment arrived. writing your articles into the blockchain.';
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

  function drawWaiting() {
    main.innerHTML = `${head(3)}<div class="pane"><p><strong id="send"></strong> to make ${esc(titles)} permanent, from any litecoin wallet or exchange.</p>
    <div class="pay-box" id="pay-box"></div>
    <p id="state" role="status"></p><p class="err small" id="trouble" role="alert"></p>
    <p class="small">${ready && !ready.safe ? '<strong>your browser does not keep this payment. save the backup file before you pay.</strong>' : 'to be safe, save the backup file before you pay. with it you can finish on any device, or get your money back.'}</p>
    <div class="bar-row"><button class="btn" id="save">save the backup file</button><button class="btn" id="cancel">cancel</button><button class="btn" id="refund" hidden>send my money back</button></div></div>`;
    $('#save').onclick = () => download(backupName(job), new Blob([backupText(job)], { type: 'application/json' }));
    $('#cancel').onclick = async () => {
      // Look once more, so a payment that just arrived is not forgotten.
      const paid = await api.payments(job.address).catch(() => null);
      if (!here()) return;
      if (!paid || paid.length) {
        trouble = paid ? '' : 'the network could not be asked whether you paid already. please try again.';
        return draw();
      }
      removeJob(job.address);
      void api.release(job.hold).catch(() => {});
      go('/perm');
    };
    $('#refund').onclick = async () => {
      stopped = true;
      try {
        const txid = await payment.refund();
        if (!here()) return;
        main.innerHTML = `${head(3)}<div class="pane"><p>[x] your money is on its way back to ${esc(job.destination)}, minus the network fee.</p><p class="small addr">${esc(txid)}</p><a class="btn go" href="/perm">back to choosing</a></div>`;
      } catch (err) {
        trouble = (err as Error).message;
        stopped = false;
        draw();
        void loop();
      }
    };
  }

  function drawWriting() {
    const people = Array.from({ length: 12 }, () => '<pre class="person"> o \n/|\\\n/ \\</pre>').join('');
    main.innerHTML = `${head(3)}<div class="pane"><div class="progress"><p class="progress-label">pieces written <strong id="share"></strong></p><div class="progress-people" aria-hidden="true">${people}</div></div><p id="state" role="status"></p><p class="err small" id="trouble" role="alert"></p><p class="dim small">please keep this page open. if you close it, come back later and it goes on where it stopped.</p><div class="bar-row"><button class="btn" id="save">save the backup file</button></div></div>`;
    $('#save').onclick = () => download(backupName(job), new Blob([backupText(job)], { type: 'application/json' }));
  }

  let stopped = false;
  const loop = async () => {
    while (here() && !stopped) {
      try {
        const done = await payment.step();
        trouble = '';
        if (done) {
          await refresh().catch(() => {});
          if (here()) showDone(job, batch.plans.reduce((n, p) => n + p.body.length, 0));
          return;
        }
      } catch (err) {
        const waiting = progress.stage === 'writing' && err instanceof ApiError;
        trouble = waiting
          ? 'the network has not taken this step yet. it is tried again by itself; your money is safe.'
          : `${(err as Error).message}`;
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

function showDone(job: Job, bytes: number) {
  const here = stillHere();
  const one = job.articles.length === 1;
  const first = job.articles[0]!;
  const name = job.by || ANONYMOUS;
  chosen.clear();
  main.innerHTML = `${head(4)}<div class="pane"><p>[x] done. ${one ? 'this article was' : 'these articles were'} made permanent by</p><p class="sig sig--big">${esc(name)}</p><p>${job.articles.map((a) => `<a href="${esc(wikiPath(a.page))}">${esc(a.title)}</a>`).join(', ')}</p><p class="small" id="settled" role="status">written. the network puts it in a block now, usually within a few minutes. you don't need to wait here.</p><p>together we made ${plural(state.permanent.length, 'article')} permanent. thank you for helping.</p><div class="bar-row"><a class="btn go" href="${esc(wikiPath(first.page))}">open the article</a><a class="btn go" href="${esc(personPath(name))}">see everything by ${esc(name)}</a></div></div><section class="share" id="share-cards"></section>${circle()}`;
  myWallet.set(job.destination);
  void watchBlock(job, here);
  // Loaded only now: most visitors never need the typeface and the drawing.
  void Promise.all([import('./share'), api.wallet(job.destination).catch(() => null)])
    .then(([{ shareCards }, wallet]) =>
      here()
        ? shareCards(
            $('#share-cards'),
            { by: job.by, address: job.destination, articles: job.articles, bytes, txid: job.sent[0]!, wallet: wallet && summary(wallet) },
            {
              title: 'show that you are part of it',
              about: `choose a card and post it. the star on it is yours. you find your cards again in <a href="/wallet">my wallet</a>.`,
              justNow: true,
            },
          )
        : undefined,
    )
    .catch(() => {});
}

async function watchBlock(job: Job, here: () => boolean) {
  while (here()) {
    const settled = await settle(job).catch(() => false);
    if (!here()) return;
    if (settled) $('#settled').textContent = '[x] in the blockchain, confirmed by the network.';
    else if (!job.done) $('#settled').innerHTML = 'the network lost a piece. <a href="/perm/pay">write it again</a>, it costs nothing.';
    if (settled || !job.done) return;
    await new Promise((r) => setTimeout(r, POLL_MS));
  }
}

/** A line on every page while a payment is not finished. */
export function resumeLine(path: string) {
  const line = $('#resume');
  const job = openJob();
  line.hidden = !job || path === '/perm/pay';
  if (job) line.innerHTML = `your payment for ${esc(job.articles.map((a) => a.title).join(', '))} is not finished. <a href="/perm/pay">continue</a>`;
}
