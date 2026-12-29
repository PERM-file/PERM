import { formatCoins, loadPocket, POCKET } from '@perm/inscribe';
import { troubleOf } from '../../shared/trouble';
import { api, ApiError } from './api';
import { $, $$, download, esc, main, num, plural, stillHere } from './dom';
import { backupName, backupText, loadJobs, settle } from './jobs';
import { costOf, forgetOrder, loadOrder, minutesOf, piecesOf, roundsOf, runOrder, saveOrder, waitingItems, type Now, type Order } from './order';
import { duration, head, listed, showDone } from './perm';
import { closePocket, openPocket } from './pocket';
import { go } from './router';
import { about, chosen, refresh, state } from './state';
import { drawStopper, type Stopper } from './stopper';

/** A large order: fill the pocket once, then watch it being written round by round. */

const POLL_MS = 8_000;

const price = (litoshis: bigint) => `${formatCoins(litoshis)} LTC${state.usd ? ` (${about(litoshis)})` : ''}`;

export function showRounds(order: Order) {
  if (order.started) return void showRunning(order);
  const here = stillHere();
  const { items } = order;
  const cost = costOf(items, order.feeRate);
  main.innerHTML = `${head(3)}<div class="pane"><p>to make ${esc(listed(items))} permanent, in ${plural(roundsOf(items).length, 'round')}:</p>
  <dl class="kv"><dt>you need</dt><dd><strong>${price(cost)}</strong>, a little more than the exact price. what is not used stays in your ${POCKET.name}.</dd><dt>then</dt><dd>press start once. every round pays itself, one after the other.</dd><dt>time</dt><dd>${duration(minutesOf(items))} or longer, while this page is open.</dd></dl>
  <p class="small">if somebody else makes one of these articles permanent first, it is left out and you don't pay for it.</p>
  <div id="pocket"></div><p class="err small" id="trouble" role="alert"></p>
  <div class="bar-row"><button class="btn" id="cancel">cancel</button></div></div>`;
  $('#cancel').onclick = () => {
    forgetOrder();
    go('/perm');
  };
  openPocket($('#pocket'), {
    pay: {
      label: `start, and pay from your ${POCKET.name}`,
      amount: () => cost,
      paid: () => order.started,
      run: async () => {
        order.started = true;
        if (!saveOrder(order)) {
          order.started = false;
          throw new Error('your browser does not keep this order. free some space or leave private browsing, then try again.');
        }
        chosen.clear();
        if (here()) void showRunning(order);
      },
    },
  });
}

const LOCK = 'permwiki.order';
/** Ends the wait of the page that carried the order before, so that it lets go at once. */
let wake = () => {};

/** Only one tab may carry the order: two would pay for the same round. Another one waits for its turn. */
async function alone(work: () => Promise<void>, waiting: () => void) {
  if (!navigator.locks) return work();
  wake();
  const timer = setTimeout(waiting, 1_000);
  await navigator.locks.request(LOCK, () => {
    clearTimeout(timer);
    return work();
  });
}

/** Keeps the screen on, where the browser can. A sleeping device writes nothing. */
function stayAwake() {
  let lock: { release(): Promise<void> } | undefined;
  let over = false;
  const ask = async () => {
    if (over || document.hidden) return;
    lock = await navigator.wakeLock?.request('screen').catch(() => undefined);
    if (over) void lock?.release();
  };
  document.addEventListener('visibilitychange', ask);
  void ask();
  return () => {
    over = true;
    document.removeEventListener('visibilitychange', ask);
    void lock?.release().catch(() => {});
  };
}

async function showRunning(order: Order) {
  const here = stillHere();
  closePocket();
  await alone(
    async () => {
      if (!here()) return;
      const sleep = stayAwake();
      // Another tab may have gone on with it, or finished it.
      const now = loadOrder();
      try {
        if (now?.id === order.id) await carry(now, here);
        else go('/perm', true);
      } finally {
        sleep();
      }
    },
    () => {
      if (here()) main.innerHTML = `${head(3)}<div class="pane"><p><strong>this order is running in another tab.</strong></p><p class="small">please keep that tab open. if you close it, this one takes over by itself.</p></div>`;
    },
  );
}

async function carry(order: Order, here: () => boolean) {
  let stopper = null as Stopper | null;
  let failed = 0;
  let trouble = '';
  /** The pocket is only shown while it is needed. */
  let pocketFor: Now | null = null;
  let returning = false;

  const people = Array.from({ length: 12 }, () => '<pre class="person"> o \n/|\\\n/ \\</pre>').join('');
  main.innerHTML = `${head(3)}<div class="pane"><p>making ${esc(listed(order.items))} permanent.</p><div class="progress"><p class="progress-label">pieces written <strong id="share"></strong></p><div class="progress-people" aria-hidden="true">${people}</div></div>
  <dl class="kv"><dt>round</dt><dd id="round"></dd><dt>now</dt><dd id="state" role="status"></dd><dt>still to pay</dt><dd id="left"></dd><dt id="taken-label" hidden>left out</dt><dd id="taken" hidden></dd></dl>
  <div id="stopper" role="alert"></div><div id="pocket"></div><p class="err small" id="trouble" role="alert"></p>
  <p class="dim small">please keep this page open. if it closes, nothing is lost: come back and it goes on where it stopped. to read meanwhile, use another tab.</p>
  <div class="bar-row"><button class="btn go" id="pause"></button><button class="btn" id="back" hidden>take this round's money back</button><button class="btn" id="save" hidden>save a backup of this round</button><button class="btn" id="stop">stop for good</button></div>
  <div id="sure" hidden><p class="small">what is written stays. a round that is paid already is still finished, then no new one starts. the rest of your money stays in your ${POCKET.name}.</p><button class="btn btn--solid go" id="stop-now">yes, stop this order</button></div></div>`;

  const run = runOrder(order, () => {
    if (here()) draw();
  });

  function draw() {
    const { now, round } = run;
    const left = waitingItems(order);
    const taken = order.items.filter((i) => i.state === 'taken');
    const count = piecesOf(order.items) - piecesOf(taken);
    /** A finished round whose pieces the network lost. */
    const again = !!round && order.rounds.includes(round.job.address);
    // Finished rounds count by article, the current one by piece.
    const pieces = piecesOf(order.items.filter((i) => i.state === 'written')) + (round && !again ? round.payment.progress.written : 0);
    const share = count ? Math.min(1, pieces / count) : 1;
    $('#share').textContent = `${num(Math.min(pieces, count))} of ${num(count)}`;
    $$('.person').forEach((p, i) => p.classList.toggle('person--on', i < Math.ceil(share * 12)));

    const ahead = roundsOf(left).length;
    const open = loadJobs().some((j) => j.order === order.id && !j.done);
    const rounds = Math.max(1, order.rounds.length + ahead + (open && !again ? 1 : 0));
    $('#round').textContent = `${Math.min(order.rounds.length + 1, rounds)} of ${rounds}`;
    $('#left').textContent = left.length && !order.stopped ? `${price(costOf(left, order.feeRate))}, for ${plural(left.length, 'article')}` : 'nothing';
    for (const id of ['#taken', '#taken-label']) $(id).hidden = !taken.length;
    $('#taken').textContent = `${plural(taken.length, 'article')} that others made permanent or reserved. you did not pay for ${taken.length === 1 ? 'it' : 'them'}.`;

    const progress = round?.payment.progress;
    const writing = !progress
      ? 'getting ready.'
      : again
        ? 'the network lost pieces of an earlier round. sending them again, it costs nothing.'
        : progress.missing > 0n
          ? `paid from your ${POCKET.name}. it arrives in a moment.`
          : progress.waitingForBlock
            ? 'the next pieces follow after the next block, usually within a few minutes.'
            : 'writing your articles into the blockchain.';
    const text: Record<Now, string> = {
      preparing: `preparing the next articles${run.prepared ? `, ${run.prepared[0]} of ${run.prepared[1]}` : ''}.`,
      writing,
      change: `waiting for the next block. then the money in your ${POCKET.name} can be used again.`,
      empty: `your ${POCKET.name} needs about ${price(run.missing)} more for the rest. it goes on by itself once that is there.`,
      pocket: `your ${POCKET.name} is not open in this browser. please open the one you started with.`,
      fee: `paused, because network fees went up a lot. go on only if the new price is fine for you.`,
      taken: 'the articles that are left are reserved by others right now. they are tried again every ten minutes.',
      paused: `paused. your money is in your ${POCKET.name}.`,
      done: 'done.',
    };
    $('#state').textContent = stopper ? 'waiting, see below.' : `${order.paused && round ? 'pausing after this round. ' : order.stopped && round ? 'stopping after this round. ' : ''}${text[now]}`;
    $('#trouble').textContent = trouble && `! ${trouble}`;
    const paid = !!progress && (!!round.job.split || progress.received > 0n);
    drawStopper(
      $('#stopper'),
      stopper,
      paid ? `what is written stays yours. the money of this round is safe, only you can move it. everything else is in your ${POCKET.name}.` : `it is in your ${POCKET.name}. nothing was paid for this round yet.`,
      details,
    );
    $('#pause').textContent = now === 'fee' ? 'go on at the new price' : order.paused ? 'go on' : 'pause after this round';
    // Going on is what most people want then; pausing never needs to stand out.
    $('#pause').classList.toggle('btn--solid', now === 'fee' || order.paused);
    $('#pause').hidden = !!order.stopped;
    $('#stop').hidden = !!order.stopped;
    $('#save').hidden = !paid;
    $('#back').hidden = !(paid && progress.written < round.batch.plans.length && !round.job.back && stopper && (stopper.trouble.stuck || failed >= 3));

    const wanted = now === 'empty' || now === 'pocket' ? now : null;
    if (wanted !== pocketFor) {
      pocketFor = wanted;
      closePocket();
      $('#pocket').innerHTML = '';
      if (wanted) openPocket($('#pocket'), { pay: { label: 'go on', amount: () => costOf(waitingItems(order), order.feeRate), paid: () => false, run: async () => wake() } });
    }
  }

  /** For the project, to find out what happened. Never a key. */
  const details = () => {
    const { round } = run;
    return [
      `code: ${stopper?.trouble.code}`,
      `since: ${stopper?.since}`,
      `step: ${run.now}, round ${order.rounds.length + 1}, ${failed} tries`,
      `order: ${plural(order.items.length, 'article')}, ${plural(waitingItems(order).length, 'article')} left`,
      ...(round ? [`payment address: ${round.job.address}`, `round: ${round.payment.progress.stage}, ${round.payment.progress.written} of ${round.batch.plans.length} pieces written`] : []),
      ...(round?.job.split ? [`split: ${round.job.split.txid}`] : []),
      `edition: ${order.edition}, fee rate ${round?.job.feeRate ?? order.feeRate}`,
      `answer: ${stopper?.raw}`,
    ].join('\n');
  };

  $('#pause').onclick = async () => {
    trouble = '';
    try {
      if (run.now === 'fee') {
        const { feeRate } = await api.conditions();
        order.feeRate = feeRate;
        order.paused = false;
      } else order.paused = !order.paused;
      saveOrder(order);
    } catch (err) {
      trouble = (err as Error).message;
    }
    if (!here()) return;
    draw();
    wake();
  };
  $('#stop').onclick = () => ($('#sure').hidden = !$('#sure').hidden);
  $('#stop-now').onclick = () => {
    order.stopped = true;
    saveOrder(order);
    $('#sure').hidden = true;
    draw();
    wake();
  };
  $('#save').onclick = () => run.round && download(backupName(run.round.job), new Blob([backupText(run.round.job)], { type: 'application/json' }));
  $('#back').onclick = () => {
    returning = true;
    ($('#back') as HTMLButtonElement).disabled = true;
    wake();
  };

  /** The money for what this round has not written returns to the pocket; its articles wait for a new round. */
  async function giveBack() {
    returning = false;
    try {
      if (!run.round) return;
      const { pieces } = await run.round.payment.giveUp();
      if (pieces === run.round.batch.plans.length) run.round = null;
      order.paused = true;
      saveOrder(order);
      trouble = '';
      stopper = null;
      failed = 0;
    } catch (err) {
      trouble = err instanceof ApiError ? `the money could not be sent back yet: ${troubleOf(err.message, err.status).what} please try again in a few minutes.` : (err as Error).message;
    }
    if (here()) {
      ($('#back') as HTMLButtonElement).disabled = false;
      draw();
    }
  }

  draw();
  while (here()) {
    // Between two steps, so that nothing else touches the round meanwhile.
    if (returning) await giveBack();
    try {
      if (await run.step()) return void (here() && (await finish(order, here)));
      stopper = null;
      failed = 0;
    } catch (err) {
      const raw = (err as Error).message;
      const found = troubleOf(raw, err instanceof ApiError ? err.status : null);
      failed++;
      if (found.code === 'BLOCK' && run.round) run.round.payment.progress.waitingForBlock = true;
      // A long order reaches the limit on requests now and then. That passes within a minute.
      if (found.code === 'FEE') found.next = "wait until fees fall, or take this round's money back. then its articles are written in a new round, at the new price.";
      const patience = found.code === 'BUSY' ? 12 : 1;
      if (found.stuck || (failed > patience && found.code !== 'BLOCK')) {
        stopper = { trouble: found, raw, since: stopper?.trouble.code === found.code ? stopper.since : new Date().toISOString() };
      }
    }
    if (!here()) return;
    draw();
    await new Promise<void>((r) => {
      const timer = setTimeout(r, POLL_MS);
      wake = () => {
        clearTimeout(timer);
        r();
      };
    });
  }
}

async function finish(order: Order, here: () => boolean) {
  await refresh().catch(() => {});
  if (!here()) return;
  closePocket();
  const articles = order.items.filter((i) => i.state === 'written');
  const taken = order.items.filter((i) => i.state === 'taken').length;
  const open = order.items.length - articles.length - taken;
  const notes = [
    ...(taken ? [`${plural(taken, 'article')} had been made permanent or reserved by others, so you did not pay for ${taken === 1 ? 'it' : 'them'}.`] : []),
    ...(open ? [`you stopped this order early, so ${plural(open, 'article')} ${open === 1 ? 'was' : 'were'} not written.`] : []),
    ...(loadPocket() ? [`what you did not use is in your ${POCKET.name}.`] : []),
  ];
  forgetOrder();
  if (!articles.length) {
    main.innerHTML = `${head(3)}<div class="pane"><p>[x] this order is closed. nothing was written.</p><p class="small">${esc(notes.join(' '))}</p><div class="bar-row"><a class="btn go" href="/perm">back to choosing</a><a class="btn go" href="/pocket">open my ${POCKET.name}</a></div></div>`;
    return;
  }
  showDone({
    by: order.by,
    keep: order.keep,
    destination: order.destination,
    address: order.rounds[0]!,
    articles,
    bytes: articles.reduce((n, i) => n + i.size, 0),
    txid: order.txid!,
    note: notes.join(' '),
    settle: async () => {
      const mine = () => loadJobs().filter((j) => j.order === order.id);
      for (const job of mine()) await settle(job).catch(() => false);
      const rest = mine();
      return !rest.length ? 'settled' : rest.some((j) => !j.done) ? 'lost' : 'waiting';
    },
  });
}
