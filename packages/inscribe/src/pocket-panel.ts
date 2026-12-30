import {
  balanceOf,
  emptyPocket,
  forgetPocket,
  loadPocket,
  MAX_MOVED,
  moveKept,
  newPocket,
  parsePocket,
  POCKET,
  pocketFile,
  pocketFileName,
  savePocket,
  usable,
  walletPocket,
  type Pocket,
  type PocketNet,
} from './pocket';
import { base58 } from '@scure/base';
import { loadAccount, saveAccount, shortAddress } from './account';
import { declinedInWallet } from './coinwallet';
import { formatCoins, type Utxo } from './ordinals';
import {
  backSays, dropBack, forgetSwap, formatSol, lamportsBack, lamportsFor, litoshisFor, loadBack, loadSwap, lookAtBack, lookAtSwap,
  markBackSeen, markSeen, pageLink, startBack, startSwap, swapEnded, type Swap, type SwapBack, type SwapNet, type SwapOffer,
} from './swap';
import { findSolanaWallets, keyFromWallet, watchSolanaWallets, type SolanaWallet } from './solana';

/**
 * The pocket as visitors see it, the same on both sites: make one, save its
 * backup, fill it, pay from it, send everything out again. Plain DOM, so that
 * it fits into either of them.
 */

export interface PanelOptions {
  net: PocketNet;
  /** An amount in dollars, or null while there is no price. */
  usd: (litoshis: bigint) => number | null;
  /** Markup of a QR code. */
  qr: (text: string) => string;
  /** Something to pay right now. Leaves out everything else that a pocket can do. */
  pay?: { label: string; amount: () => bigint; run: (p: Pocket) => Promise<void>; paid: () => boolean };
  /** Offers to fill it with SOL. Left out where the site has no swap service. */
  swap?: SwapNet;
  /** Only make or open a pocket: used where somebody chooses to keep an inscription in it. */
  onlyOpen?: boolean;
  /** Called whenever there is a pocket that is backed up, and when it goes away. */
  onPocket?: (p: Pocket | null) => void;
}

const POLL_MS = 10_000;
/** The service's rate moves, so it is asked again after a minute. */
const OFFER_MS = 60_000;
/** After this long, a payment that nobody saw needs a look into the wallet. */
const UNSEEN_MS = 5 * 60_000;
const { name: NAME, fill: FILL, most: MOST } = POCKET;

function download(name: string, text: string) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
}

const problemOf = (err: unknown) => `! ${(err as Error).message}`;

/** Shows the pocket in an element. Returns a function that stops it. */
export function mountPocket(el: HTMLElement, o: PanelOptions): () => void {
  let stopped = false;
  let pocket = loadPocket();
  /** The browser would not keep it. */
  let loose = false;
  let coins: Utxo[] = [];
  let kept: Utxo[] = [];
  let looked = false;
  let busy = false;
  /** What drawNone last showed, so that a wallet loading late can join it. */
  let offered = '';
  let swap: Swap | null = null;
  /** The one before, which ended and was read. Its order can still be looked up. */
  let last: Swap | null = null;
  let offer: SwapOffer | null = null;
  let offerAt = 0;
  /** What the part about SOL shows now, so that typing in it is not disturbed. */
  let swapShown = '';
  /** The way back to SOL: the newest one, the price, and what is shown of it. */
  let back: SwapBack | null = null;
  let backOffer: SwapOffer | null = null;
  let backOfferAt = 0;
  let backTrouble = '';
  let backShown = '';
  /** Swap everything, until an amount is typed. */
  let backAll = true;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const $ = <T extends HTMLElement = HTMLElement>(name: string) => el.querySelector<T>(`[data-p="${name}"]`);
  const text = (name: string, value: string) => {
    const at = $(name);
    if (at && at.textContent !== value) at.textContent = value;
  };
  const show = (name: string, on: boolean) => {
    const at = $(name);
    if (at) at.hidden = !on;
  };
  const amount = (v: bigint) => {
    const usd = o.usd(v);
    return `${formatCoins(v)} LTC${usd === null ? '' : usd > 0 && usd < 0.01 ? ' (less than $0.01)' : ` (about $${usd.toFixed(2)})`}`;
  };
  const on = (name: string, run: () => unknown) => {
    const at = $(name);
    if (at) at.onclick = () => void run();
  };

  /** One step at a time, with its problem shown next to it. */
  const act = async (run: () => Promise<string | void>) => {
    if (busy) return;
    busy = true;
    text('problem', '');
    text('said', '');
    update();
    try {
      const said = await run();
      if (said) text('said', said);
    } catch (err) {
      text('problem', problemOf(err));
    } finally {
      busy = false;
      if (!stopped) {
        update();
        void look();
      }
    }
  };

  const keep = (p: Pocket) => {
    loose = !savePocket(p);
    pocket = p;
  };
  const saveFile = () => pocket && download(pocketFileName(pocket), pocketFile(pocket));

  // --- No pocket yet ---------------------------------------------------------------

  const openWith = (w: SolanaWallet) =>
    act(async () => {
      text('said', `please look at ${w.name}…`);
      try {
        let account = '';
        const known: SolanaWallet = {
          ...w,
          async connect() {
            const c = await w.connect();
            account = base58.encode(c.publicKey);
            return c;
          },
        };
        const key = await keyFromWallet(known, async (k) => {
          const p = newPocket(k);
          const inside = await Promise.all([o.net.payments(p.address), o.net.payments(p.keep)]);
          return inside.flat().length > 0;
        });
        if (stopped) return;
        keep(walletPocket(key, w.name, account));
        // Whoever opens a pocket has connected the wallet: the header shows it too.
        if (!loadAccount()) saveAccount({ kind: 'solana', name: w.name, address: account });
        draw();
      } catch (err) {
        text('said', '');
        throw declinedInWallet(err) ? new Error('you declined in your wallet. nothing happened.') : err;
      }
    });

  function drawNone() {
    const wallets = findSolanaWallets();
    offered = wallets.map((w) => w.name).join();
    el.innerHTML = `<div class="pocket"><p><strong>a ${NAME} is a little litecoin in this browser.</strong> fill it once, then save things with one click. no litecoin wallet, no account.</p>
    <div class="pocket-part" data-p="wallets"${wallets.length ? '' : ' hidden'}><p><strong>open it with your solana wallet.</strong> it signs a message, twice the first time. that costs nothing and moves no money. the same wallet opens the same ${NAME} on any device.</p><div class="pocket-acts" data-p="names"></div><p class="dim small">the signature is the key: never sign this message on a site that is not PERM.</p></div>
    <div class="pocket-part"><p>${wallets.length ? 'or without a wallet, with a backup file:' : `<strong>keep its key in a backup file.</strong> have a solana wallet? open this page in the browser that has it, or inside the wallet's app, and you need no file.`}</p>
    <div class="pocket-acts"><button class="btn${wallets.length ? '' : ' btn--solid'}" data-p="new">make a new ${NAME}</button><button class="btn" data-p="open">open a backup file</button></div></div>
    <p class="dim small">only you have the key. PERM never holds your money and can't restore it.</p>
    <input type="file" accept=".json,application/json" data-p="file" hidden><p class="small" data-p="said" role="status"></p><p class="small status--err" data-p="problem" role="alert"></p></div>`;
    for (const w of wallets) {
      const b = document.createElement('button');
      b.className = 'btn btn--solid';
      // The name comes from the wallet: text, never markup.
      b.textContent = `open with ${w.name}`;
      b.onclick = () => void openWith(w);
      $('names')!.append(b);
    }
    on('new', () => {
      try {
        keep(newPocket());
        draw();
      } catch (err) {
        // Made in another tab meanwhile: use that one.
        pocket = loadPocket();
        if (pocket) draw();
        else text('problem', problemOf(err));
      }
    });
    on('open', () => $('file')!.click());
    const file = $<HTMLInputElement>('file')!;
    file.onchange = async () => {
      try {
        keep(parsePocket(await file.files![0]!.text()));
        draw();
      } catch (err) {
        text('problem', problemOf(err));
      }
      file.value = '';
    };
  }

  // --- Backup first ------------------------------------------------------------------

  function drawBackup() {
    el.innerHTML = `<div class="pocket"><p><strong>first, save the backup file.</strong> it holds the only other key to your ${NAME}. without it, clearing this browser would lose what is inside, and nobody could bring it back.</p>
    <p class="dim small">keep it private: whoever has the file can spend what is inside.</p>
    <div class="pocket-acts"><button class="btn btn--solid" data-p="save">save the backup file</button><button class="btn" data-p="have" hidden>i have the file</button></div>
    <p class="small" data-p="check" hidden>please check that the file is in your downloads, then go on.</p><p class="small status--err" data-p="problem" role="alert"></p></div>`;
    on('save', () => {
      saveFile();
      show('have', true);
      show('check', true);
    });
    on('have', () => {
      try {
        keep({ ...pocket!, backedUp: true });
        draw();
      } catch (err) {
        text('problem', problemOf(err));
      }
    });
  }

  // --- Ready --------------------------------------------------------------------------

  function drawReady() {
    const p = pocket!;
    if (o.onlyOpen) {
      el.innerHTML = `<div class="pocket"><p>[x] your ${NAME} is ready.</p>${loose ? LOOSE : ''}</div>`;
      return;
    }
    el.innerHTML = `<div class="pocket"><p>in your ${NAME}: <strong data-p="ready">looking…</strong></p>
    <p class="small" data-p="arriving" hidden></p><p class="small warn" data-p="much" hidden>! this is a ${NAME}, not a wallet. please keep no more than about $${MOST} in it.</p>${loose ? LOOSE : ''}
    ${o.pay ? `<button class="btn btn--solid" data-p="pay" disabled>one moment…</button>` : ''}
    ${o.swap ? '<div class="pocket-part" data-p="swap"></div><p class="small" data-p="last" hidden></p>' : ''}
    <div class="pocket-fill" data-p="fill"><p>${o.swap ? '<strong>or fill it with litecoin.</strong> send it to this address' : 'to fill it, send litecoin to this address'}, from any wallet or exchange.<span data-p="enough"> $${FILL[0]} to $${FILL[1]} is enough for many saves.</span></p>
    <div class="pay-box">${o.qr(`litecoin:${p.address}`)}<div class="pay-fields"><p class="addr">${p.address}</p><p><button class="btn" data-p="copy">copy address</button></p></div></div>
    <p class="small"><strong>paying in ${o.swap ? 'another coin' : 'SOL or another coin'}?</strong> use a swap service you trust that sends litecoin, and enter this address as the receiver. most need at least a few dollars, and their own terms apply.</p>
    <p class="dim small">only send litecoin here, no inscriptions. everything paid from one ${NAME} can be linked by anyone who looks at the chain.</p></div>
    ${o.pay ? '' : `${o.swap ? '<div class="pocket-part" data-p="back" hidden></div>' : ''}${REST}`}
    <p class="small" data-p="said" role="status"></p><p class="small status--err" data-p="problem" role="alert"></p>
    <p class="small">${p.wallet ? `<span data-p="opener"></span> ` : ''}<button class="link" data-p="save">${p.wallet ? 'save a backup file too' : 'save the backup file again'}</button><button class="link" data-p="remove" hidden>${p.wallet ? 'close it in this browser' : 'remove it from this browser'}</button></p></div>`;
    text('opener', `${p.wallet} opens this ${NAME} on any device.`);
    on('copy', async () => {
      await navigator.clipboard.writeText(p.address).then(
        () => text('copy', 'copied'),
        () => text('copy', 'please select and copy it'),
      );
      setTimeout(() => text('copy', 'copy address'), 2_000);
    });
    showSwap(o.swap ? loadSwap(p.address) : null);
    swapShown = '';
    drawSwap();
    back = o.swap ? loadBack(p.address) : null;
    backShown = '';
    backAll = true;
    drawBack();
    on('save', saveFile);
    on('pay', () => act(() => o.pay!.run(p)));
    const send = (field: string, build: (to: string, rate: number) => { hex: string; txid: string }, said: string) =>
      act(async () => {
        const to = $<HTMLInputElement>(field)!.value.trim();
        const [money, inscriptions, rate] = await Promise.all([o.net.payments(p.address), o.net.payments(p.keep), o.net.feeRate()]);
        coins = money;
        kept = inscriptions;
        const tx = build(to, rate);
        await o.net.broadcast(tx.hex);
        return `[x] ${said} ${tx.txid}`;
      });
    on('empty', () => send('to', (to, rate) => emptyPocket(p, coins, to, rate), 'your litecoin is on its way. transaction'));
    on('move', () => send('keeper', (to, rate) => moveKept(p, kept, coins, to, rate), 'your inscriptions are on their way. transaction'));
    on('remove', () =>
      act(async () => {
        // Look once more: something may have arrived a moment ago. A wallet opens it again, whatever is inside.
        const all = p.wallet ? [] : await Promise.all([o.net.payments(p.address), o.net.payments(p.keep)]);
        if (all.flat().length) throw new Error(`something arrived in your ${NAME}. it stays here.`);
        if (!p.wallet && swap && !swapEnded(swap)) throw new Error('litecoin from your swap is still on its way here.');
        if (!p.wallet && back && !swapEnded(back)) throw new Error(`your swap to SOL is not finished. if it fails, the litecoin comes back to this ${NAME}.`);
        forgetPocket();
        pocket = null;
        draw();
      }),
    );
  }

  // --- Filling it with SOL ------------------------------------------------------------------

  const dollars = (lamports: bigint) => (offer && o.usd(litoshisFor(lamports, offer))) ?? null;
  const priceOfOne = () => o.usd(100_000_000n);

  /** What is typed as lamports, or why it can't be swapped. */
  function wanted(): bigint | string {
    const price = priceOfOne();
    if (!offer || !price) return 'there is no price right now. trying again.';
    const typed = Number($<HTMLInputElement>('dollars')!.value.replace(',', '.'));
    if (!(typed > 0) || typed > 1e6) return 'please enter an amount in dollars.';
    const v = lamportsFor(typed, offer, price);
    if (v < BigInt(offer.min)) return `${offer.service} takes at least $${Math.ceil(dollars(BigInt(offer.min))! * 100) / 100}.`;
    if (v > BigInt(offer.max)) return `${offer.service} takes at most $${Math.floor(dollars(BigInt(offer.max))!)}.`;
    return v;
  }

  function showAmount() {
    if (!$('dollars')) return;
    const v = wanted();
    text('gets', typeof v === 'string' ? v : `${formatSol(v)} SOL becomes about ${formatCoins(litoshisFor(v, offer!))} LTC, less the network fee.`);
    el.querySelectorAll<HTMLButtonElement>('[data-p="payers"] button').forEach((b) => (b.disabled = busy || typeof v === 'string'));
  }

  /** Enough for what is being paid, and never less than the service takes. */
  function suggested(): number {
    const missing = o.pay ? o.pay.amount() - balanceOf(coins).ready : 0n;
    return Math.max(FILL[1], Math.ceil((dollars(BigInt(offer!.min)) ?? 0) * 1.1), Math.ceil((o.usd(missing > 0n ? missing : 0n) ?? 0) * 1.1 + 0.5));
  }

  const showSwap = (s: Swap | null) => {
    swap = s?.seen ? null : s;
    last = s?.seen ? s : null;
  };

  /** One line about the last swap, with the way back to its order. */
  function drawLast() {
    const at = $('last');
    if (!at) return;
    at.hidden = !last;
    if (!last) return;
    at.innerHTML = 'last swap: <span></span>, <a target="_blank" rel="noopener noreferrer"></a>.';
    const how = last.state === 'done' ? `${formatSol(BigInt(last.lamports))} SOL${last.received ? ` to ${formatCoins(BigInt(last.received))} LTC` : ''}` : last.state === 'refunded' ? 'sent back to your wallet' : 'not paid';
    at.querySelector('span')!.textContent = how;
    const link = at.querySelector('a')!;
    link.textContent = `your order at ${last.service}`;
    const page = pageLink(last.page);
    if (page) link.href = page;
  }

  function drawSwap() {
    drawLast();
    const at = $('swap');
    if (!at || !pocket) return;
    const wallets = findSolanaWallets().filter((w) => w.pays);
    const now = swap ? `${swap.id} ${swap.state} ${!!swap.signature} ${unseen(swap)}` : offer && priceOfOne() ? `form ${wallets.map((w) => w.name).join()}` : 'none';
    if (now === swapShown) return showAmount();
    swapShown = now;
    if (swap) {
      const s = swap;
      const sum = `${formatSol(BigInt(s.lamports))} SOL`;
      at.innerHTML = `<p data-p="swapnow" role="status"></p><p class="small"><a data-p="order" target="_blank" rel="noopener noreferrer"></a></p><button class="btn" data-p="swapend" hidden></button>`;
      text('swapnow', {
        waiting: !s.signature
          ? `your wallet was asked to pay ${sum}, but did not say whether it did. please look there first. if it was paid, wait here: it arrives by itself. if not, start again.`
          : unseen(s)
            ? `${s.service} has not seen your ${sum} yet. please look in your wallet. if the payment went through, wait here. if it failed, start again.`
            : `your ${sum} is on its way to ${s.service}.`,
        working: `${s.service} has your ${sum} and sends you litecoin. this usually takes a few minutes. you can close this page.`,
        done: `[x] ${s.service} sent your litecoin${s.received ? `, ${formatCoins(BigInt(s.received))} LTC` : ''}. it can be used after the next block. if it does not show above yet, it is on its way: please don't send it again.`,
        refund: `${s.service} could not swap your ${sum} and is sending it back to your wallet.`,
        refunded: `${s.service} sent your ${sum} back to your wallet.`,
        expired: `no payment reached ${s.service}, so nothing was swapped.`,
      }[s.state]);
      const link = $<HTMLAnchorElement>('order')!;
      const page = pageLink(s.page);
      if (page) link.href = page;
      link.textContent = `your order at ${s.service}`;
      text('swapend', swapEnded(s) ? 'ok' : 'it was not paid, start again');
      show('swapend', swapEnded(s) || (s.state === 'waiting' && (!s.signature || unseen(s))));
      on('swapend', () => {
        if (swapEnded(s)) showSwap(markSeen(s));
        else {
          forgetSwap();
          swap = null;
        }
        drawSwap();
        update();
      });
      return;
    }
    if (now === 'none') {
      at.innerHTML = `<p><strong>fill it with SOL</strong></p><p class="small" data-p="gets">asking for the price…</p>`;
      return;
    }
    at.innerHTML = `<p><strong>fill it with SOL</strong></p>
    <label class="field"><span class="small">how much, in dollars</span><input type="text" inputmode="decimal" data-p="dollars" autocomplete="off"></label><p class="small" data-p="gets" role="status"></p>
    <div class="pocket-acts" data-p="payers"></div>
    <p class="dim small">the swap is done by <span data-p="service"></span>, not by PERM, and <a data-p="terms" target="_blank" rel="noopener noreferrer">its terms</a> apply. it is not for people in some countries, such as the united states. it sees your solana address, your ${NAME}'s address and your ip address. if it can't swap, your SOL goes back to your wallet.</p>`;
    text('service', offer!.service);
    const terms = $<HTMLAnchorElement>('terms')!;
    if (offer!.terms.startsWith('https://')) terms.href = offer!.terms;
    const field = $<HTMLInputElement>('dollars')!;
    field.value = String(suggested());
    field.oninput = showAmount;
    if (!wallets.length) $('payers')!.innerHTML = '<p class="small">open this page in the browser that has your solana wallet, or inside the wallet\'s app.</p>';
    for (const w of wallets) {
      const b = document.createElement('button');
      b.className = 'btn btn--solid';
      b.textContent = `swap with ${w.name}`;
      b.onclick = () => void payWith(w);
      $('payers')!.append(b);
    }
    showAmount();
  }

  const unseen = (s: Swap) => s.state === 'waiting' && Date.now() - Date.parse(s.startedAt) > UNSEEN_MS;

  const payWith = (w: SolanaWallet) =>
    act(async () => {
      const v = wanted();
      if (typeof v === 'string') throw new Error(v);
      text('said', `please look at ${w.name}…`);
      try {
        swap = await startSwap(o.swap!, w, pocket!.address, v, offer!.service);
      } catch (err) {
        showSwap(loadSwap(pocket!.address));
        throw err;
      } finally {
        text('said', '');
        drawSwap();
      }
    });

  /** The price while nothing is swapped, or how far the swap is. Trouble here never stops the rest. */
  async function lookSwap(p: Pocket) {
    if (!o.swap) return;
    try {
      if (swap && !swapEnded(swap)) {
        const next = await lookAtSwap(o.swap, swap);
        if (pocket === p && swap?.id === next.id) swap = next;
      } else if (!swap && Date.now() - offerAt > OFFER_MS) {
        offer = await o.swap.offer();
        offerAt = Date.now();
      }
      if (!stopped && pocket === p) drawSwap();
    } catch (err) {
      if (!stopped && pocket === p && !swap && !offer) text('gets', (err as Error).message);
    }
  }

  // --- Back to SOL ------------------------------------------------------------------------

  const backGoing = () => !!back && !back.seen;

  /** What to swap in litoshis, or why it can't be. */
  function wantedBack(): bigint | string {
    const { ready } = balanceOf(coins);
    if (!backOffer) return 'there is no price right now. trying again.';
    const price = priceOfOne();
    const typed = Number($<HTMLInputElement>('backsum')?.value.replace(',', '.'));
    if (!backAll && (!price || !(typed > 0) || typed > 1e6)) return 'please enter an amount in dollars.';
    const v = backAll ? ready : BigInt(Math.round((typed / price!) * 1e8));
    const min = BigInt(backOffer.min);
    const max = BigInt(backOffer.max);
    if (v < min) return `${backOffer.service} takes at least ${amount(min)}.${ready < min ? ` there is less in your ${NAME}, so it can only be sent to a litecoin address.` : ''}`;
    if (v > max) return `${backOffer.service} takes at most ${amount(max)} at once.`;
    if (v > ready) return `there is only ${amount(ready)} in your ${NAME}.`;
    return v;
  }

  function showBack() {
    const field = $<HTMLInputElement>('backsum');
    if (!field) return;
    const { ready } = balanceOf(coins);
    const usd = o.usd(ready);
    show('backfield', usd !== null);
    if (usd === null) backAll = true;
    else if (backAll) field.value = usd.toFixed(2);
    show('backall', !backAll);
    const v = wantedBack();
    text('backgets', typeof v === 'string' ? v : `${formatCoins(v)} LTC becomes about ${formatSol(lamportsBack(v, backOffer!))} SOL, less the network fees.`);
    const go = $<HTMLButtonElement>('backgo');
    if (go) go.disabled = busy || typeof v === 'string';
  }

  function drawBack() {
    const at = $('back');
    if (!at || !pocket) return;
    at.hidden = !back && balanceOf(coins).ready === 0n;
    const now = `${back ? `${back.id} ${back.state} ${!!back.hex} ${!!back.seen}` : ''} ${backGoing() ? '' : backOffer ? 'form' : 'none'}`;
    if (now === backShown) return showBack();
    backShown = now;
    const order = '<a data-p="backorder" target="_blank" rel="noopener noreferrer"></a>';
    const form = '<p><strong>swap it back to SOL</strong></p>';
    if (backGoing()) {
      const s = back!;
      const sum = `${formatCoins(BigInt(s.litoshis))} LTC`;
      at.innerHTML = `${form}<p data-p="backnow" role="status"></p><p class="small">${order}</p><button class="btn" data-p="backend" hidden></button>`;
      text('backnow', {
        waiting: s.hex
          ? `your ${sum} did not reach the litecoin network yet. trying again by itself, please keep this page open. or cancel, and it stays in your ${NAME}.`
          : `your ${sum} is on its way to ${s.service}. it counts after the next block, usually within a few minutes. you can close this page.`,
        working: `${s.service} has your ${sum} and sends you SOL. this usually takes a few minutes. you can close this page.`,
        done: `[x] ${s.service} sent ${s.received ? `${formatSol(BigInt(s.received))} SOL` : 'your SOL'} to ${shortAddress(s.to)}.`,
        refund: `${s.service} could not swap your ${sum} and is sending it back to your ${NAME}.`,
        refunded: `${s.service} sent your ${sum} back to your ${NAME}, less the network fee.`,
        expired: s.hex ? `nothing was sent. your litecoin is still in your ${NAME}.` : `! your payment reached ${s.service} too late. please open your order and ask for help there.`,
      }[s.state]);
      text('backend', swapEnded(s) ? 'ok' : `cancel, keep it in my ${NAME}`);
      show('backend', swapEnded(s) || !!s.hex);
      on('backend', () =>
        act(async () => {
          back = swapEnded(s) ? markBackSeen(s) : await dropBack(o.net, s);
          drawBack();
        }),
      );
    } else {
      at.innerHTML = `${form}<p class="small" data-p="backold" hidden>last swap: <span></span>, ${order}.</p>`;
      if (back) {
        show('backold', true);
        at.querySelector('[data-p="backold"] span')!.textContent = `${formatCoins(BigInt(back.litoshis))} LTC ${backSays(back)}`;
      }
      if (!backOffer) {
        at.insertAdjacentHTML('beforeend', '<p class="small" data-p="backgets" role="status"></p>');
        text('backgets', backTrouble || 'asking for the price…');
      } else {
        at.insertAdjacentHTML('beforeend', `<label class="field" data-p="backfield"><span class="small">how much, in dollars</span><input type="text" inputmode="decimal" data-p="backsum" autocomplete="off"></label><button class="link small" data-p="backall" hidden>all of it</button>
        <label class="field"><span class="small">to this solana address</span><input type="text" data-p="backto" autocomplete="off" autocapitalize="off" spellcheck="false"></label>
        <p class="small" data-p="backgets" role="status"></p><button class="btn btn--solid" data-p="backgo">swap it to SOL</button>
        <p class="dim small">please check the address: this can't be undone. the swap is done by <span data-p="backservice"></span>, not by PERM, and <a data-p="backterms" target="_blank" rel="noopener noreferrer">its terms</a> apply. it is not for people in some countries, such as the united states. it sees both addresses and your ip address. if it can't swap, the litecoin comes back to your ${NAME}.</p>`);
        text('backservice', backOffer.service);
        const terms = $<HTMLAnchorElement>('backterms')!;
        if (backOffer.terms.startsWith('https://')) terms.href = backOffer.terms;
        const account = loadAccount();
        // Never one that was only looked at.
        $<HTMLInputElement>('backto')!.value = account?.kind === 'solana' && !account.viewing ? account.address : (pocket.account ?? '');
        $('backsum')!.oninput = () => {
          backAll = false;
          showBack();
        };
        on('backall', () => {
          backAll = true;
          showBack();
        });
        on('backgo', () => act(swapBack));
      }
    }
    const link = $<HTMLAnchorElement>('backorder');
    if (link && back) {
      link.textContent = `your order at ${back.service}`;
      const page = pageLink(back.page);
      if (page) link.href = page;
    }
    showBack();
  }

  async function swapBack() {
    const v = wantedBack();
    if (typeof v === 'string') throw new Error(v);
    const p = pocket!;
    const to = $<HTMLInputElement>('backto')!.value;
    try {
      back = await startBack(o.swap!, o.net, p, to, backAll ? 'all' : v, backOffer!);
      backAll = true;
    } finally {
      drawBack();
    }
  }

  async function lookBack(p: Pocket) {
    if (!o.swap || o.pay) return;
    try {
      if (back && !swapEnded(back)) {
        const next = await lookAtBack(o.swap, o.net, back);
        if (pocket === p && back?.id === next.id) back = next;
      } else if (!backGoing() && balanceOf(coins).ready > 0n && Date.now() - backOfferAt > OFFER_MS) {
        backOfferAt = Date.now();
        backOffer = await o.swap.offerBack();
      }
    } catch (err) {
      backTrouble = (err as Error).message;
      if (!stopped && pocket === p && !backOffer) text('backgets', backTrouble);
    }
    if (!stopped && pocket === p && !busy) drawBack();
  }

  function update() {
    if (!pocket?.backedUp || o.onlyOpen || !looked) return;
    const { ready, arriving } = balanceOf(coins);
    text('ready', amount(ready));
    show('arriving', arriving > 0n);
    text('arriving', `${amount(arriving)} on the way. it can be used after the next block, usually within a few minutes.`);
    const usd = o.usd(ready + arriving);
    show('enough', !o.pay || (o.usd(o.pay.amount()) ?? 0) < FILL[1]);
    // A large order needs more for a while, and says so itself.
    const wanted = o.pay && !o.pay.paid() ? (o.usd(o.pay.amount()) ?? 0) * 1.25 : 0;
    show('much', usd !== null && usd > Math.max(MOST, wanted));
    const pay = $<HTMLButtonElement>('pay');
    if (pay && o.pay) {
      const enough = ready > o.pay.amount();
      const paid = o.pay.paid();
      pay.disabled = busy || !enough;
      pay.hidden = paid;
      pay.textContent = busy ? 'paying…' : enough ? o.pay.label : `not enough in your ${NAME} yet`;
      show('fill', !enough && !paid);
      show('swap', !!swap || (!enough && !paid));
    }
    showAmount();
    drawBack();
    for (const name of ['empty', 'move', 'remove']) {
      const b = $<HTMLButtonElement>(name);
      if (b) b.disabled = busy;
    }
    show('out', ready > 0n);
    show('kept', kept.length > 0);
    const movable = usable(kept).length;
    text(
      'count',
      `${kept.length} ${kept.length === 1 ? 'inscription is' : 'inscriptions are'} kept in your ${NAME}.${movable < kept.length ? ' some can be moved after the next block.' : ''}${movable > MAX_MOVED ? ` up to ${MAX_MOVED} are moved at once.` : ''}`,
    );
    show('remove', !!pocket.wallet || (!coins.length && !kept.length));
  }

  function draw() {
    if (stopped) return;
    looked = false;
    if (!pocket) drawNone();
    else if (!pocket.backedUp) drawBackup();
    else drawReady();
    o.onPocket?.(pocket?.backedUp ? pocket : null);
    void look();
  }

  async function look() {
    clearTimeout(timer);
    const p = pocket;
    if (stopped || !p?.backedUp || o.onlyOpen) return;
    if (!document.hidden && !busy) {
      try {
        const [money, inscriptions] = await Promise.all([o.net.payments(p.address), o.pay ? [] : o.net.payments(p.keep)]);
        if (stopped || pocket !== p) return;
        coins = money;
        kept = inscriptions;
        looked = true;
        update();
      } catch (err) {
        const behind = /behind/.test((err as Error)?.message ?? '');
        if (!looked || behind) text('ready', behind ? (err as Error).message : 'the network does not answer. trying again.');
      }
    }
    if (!document.hidden && !busy) await Promise.all([lookSwap(p), lookBack(p)]);
    clearTimeout(timer);
    if (!stopped) timer = setTimeout(look, POLL_MS);
  }

  draw();
  const unwatch = watchSolanaWallets(() => {
    if (!stopped && pocket?.backedUp && !busy) drawSwap();
    if (!stopped && !pocket && !busy && findSolanaWallets().map((w) => w.name).join() !== offered) drawNone();
  });
  return () => {
    stopped = true;
    unwatch();
    clearTimeout(timer);
  };
}

const LOOSE = `<p class="small warn">! this browser does not keep your ${NAME}. the backup file is the only copy: save it before you send anything.</p>`;

const REST = `<div class="pocket-part" data-p="out" hidden><label class="field"><span class="small">send all the money to another litecoin address</span><input type="text" data-p="to" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="ltc1…"></label><button class="btn" data-p="empty">send it all</button></div>
<div class="pocket-part" data-p="kept" hidden><p data-p="count"></p><label class="field"><span class="small">move them to a wallet with ordinals support. the network fee comes out of your ${NAME}.</span><input type="text" data-p="keeper" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="ltc1p…"></label><button class="btn" data-p="move">move them</button></div>`;
