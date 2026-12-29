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
import { declinedInWallet } from './coinwallet';
import { formatCoins, type Utxo } from './ordinals';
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
  /** Only make or open a pocket: used where somebody chooses to keep an inscription in it. */
  onlyOpen?: boolean;
  /** Called whenever there is a pocket that is backed up, and when it goes away. */
  onPocket?: (p: Pocket | null) => void;
}

const POLL_MS = 10_000;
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
        const key = await keyFromWallet(w, async (k) => {
          const p = newPocket(k);
          const inside = await Promise.all([o.net.payments(p.address), o.net.payments(p.keep)]);
          return inside.flat().length > 0;
        });
        if (stopped) return;
        keep(walletPocket(key, w.name));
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
    <div class="pocket-fill" data-p="fill"><p>to fill it, send litecoin to this address, from any wallet or exchange.<span data-p="enough"> $${FILL[0]} to $${FILL[1]} is enough for many saves.</span></p>
    <div class="pay-box">${o.qr(`litecoin:${p.address}`)}<div class="pay-fields"><p class="addr">${p.address}</p><p><button class="btn" data-p="copy">copy address</button></p></div></div>
    <p class="small"><strong>paying in SOL or another coin?</strong> use a swap service you trust that sends litecoin, and enter this address as the receiver. most need at least a few dollars, and their own terms apply.</p>
    <p class="dim small">only send litecoin here, no inscriptions. everything paid from one ${NAME} can be linked by anyone who looks at the chain.</p></div>
    ${o.pay ? '' : REST}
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
        forgetPocket();
        pocket = null;
        draw();
      }),
    );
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
    }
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
      } catch {
        if (!looked) text('ready', 'the network does not answer. trying again.');
      }
    }
    clearTimeout(timer);
    if (!stopped) timer = setTimeout(look, POLL_MS);
  }

  draw();
  const unwatch = watchSolanaWallets(() => {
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
