import { shortAddress } from './account';
import { otherOwner } from './connect';
import { CHAINS, formatCoins, type Received, type Utxo } from './ordinals';
import { balanceOf, loadPocket, POCKET, type Pocket } from './pocket';
import { mountPocket, type PanelOptions } from './pocket-panel';
import { backSays, formatSol, lookAtBacks, lookAtSwaps, pageLink, pastBacks, pastSwaps, type Swap, type SwapBack } from './swap';

/**
 * The pocket on the dashboard: how much is in it, everything that was put in,
 * and what was swapped back to SOL. Filling it and taking money out stay on the pocket's own page.
 */

export type CardOptions = Pick<PanelOptions, 'net' | 'usd' | 'qr' | 'swap'>;

const POLL_MS = 15_000;
const SHOWN = 5;
const { name: NAME } = POCKET;

const day = (at: number) => new Date(at).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' });

/** What the service says about a swap, in a few words. */
export function swapSays(s: Swap): string {
  return {
    waiting: s.signature ? `sent to ${s.service}, not seen there yet` : 'not known if your wallet paid it',
    working: `${s.service} is swapping it`,
    done: `swapped, ${s.service} sent ${s.received ? `${formatCoins(BigInt(s.received))} LTC` : 'the litecoin'}`,
    refund: `${s.service} could not swap it and is sending it back`,
    refunded: 'sent back to your wallet',
    expired: 'nothing was paid',
  }[s.state];
}

const orderLink = (page: string) => {
  const href = pageLink(page);
  return href ? { label: 'order', href } : null;
};

export interface TopUp {
  /** Missing while a payment waits for its block. */
  at?: number;
  amount: string;
  says: string;
  link: { label: string; href: string } | null;
}

/**
 * Swaps in both directions and arrived litecoin in one list, newest first. A swap and its arrival
 * become one entry only when the service names the very transaction that the
 * chain shows. Otherwise both are listed, because a difference is what one
 * needs to see.
 */
export function topUps(swaps: Swap[], received: Received[], backs: SwapBack[] = []): TopUp[] {
  const paid = new Map(received.map((r) => [r.txid, r]));
  const joined = new Set(swaps.flatMap((s) => (s.payout && paid.has(s.payout) ? [s.payout] : [])));
  const transaction = (txid: string) => ({ label: 'transaction', href: CHAINS.litecoin.txUrl(txid) });
  const all: TopUp[] = [
    ...swaps.map((s) => {
      const arrived = s.payout ? paid.get(s.payout) : undefined;
      return {
        at: Date.parse(s.startedAt),
        amount: `${formatSol(BigInt(s.lamports))} SOL`,
        says: arrived ? `became ${formatCoins(arrived.value)} LTC, ${arrived.confirmed ? `arrived in your ${NAME}` : 'arriving, ready after the next block'}` : swapSays(s),
        link: arrived ? transaction(arrived.txid) : orderLink(s.page),
      };
    }),
    ...received.filter((r) => !joined.has(r.txid)).map((r) => ({
      ...(r.at ? { at: r.at } : {}),
      amount: `${formatCoins(r.value)} LTC`,
      says: r.confirmed ? `arrived in your ${NAME}` : 'arriving, ready after the next block',
      link: transaction(r.txid),
    })),
  ];
  all.push(
    ...backs.map((s) => ({
      at: Date.parse(s.startedAt),
      amount: `${formatCoins(BigInt(s.litoshis))} LTC`,
      says: backSays(s),
      link: orderLink(s.page),
    })),
  );
  const when = (t: TopUp) => t.at ?? Number.MAX_SAFE_INTEGER;
  return all.sort((a, b) => when(b) - when(a));
}

/** Shows it in an element. Returns a function that stops it. */
export function mountPocketCard(el: HTMLElement, o: CardOptions): () => void {
  let stopped = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let closePanel: (() => void) | null = null;
  let all = false;
  let known = false;
  /** Why there is no balance, in the network's own words if they help. */
  let trouble = '';
  let list: TopUp[] = [];

  const $ = <T extends HTMLElement = HTMLElement>(name: string) => el.querySelector<T>(`[data-k="${name}"]`)!;
  const amount = (v: bigint) => {
    const usd = o.usd(v);
    return `${formatCoins(v)} LTC${usd === null || v === 0n ? '' : usd < 0.01 ? ', less than $0.01' : `, about $${usd.toFixed(2)}`}`;
  };

  function drawList() {
    const items = (all ? list : list.slice(0, SHOWN)).map((t) => {
      const li = document.createElement('li');
      const part = (cls: string, text: string) => {
        const s = document.createElement('span');
        s.className = cls;
        s.textContent = text;
        li.append(s);
      };
      part('dim small', t.at ? day(t.at) : 'just now');
      part('moves-sum', t.amount);
      part('moves-says', t.says);
      if (t.link) {
        const a = document.createElement('a');
        a.className = 'small';
        a.textContent = t.link.label;
        a.href = t.link.href;
        a.target = '_blank';
        a.rel = 'noopener noreferrer';
        li.append(a);
      }
      return li;
    });
    $('list').replaceChildren(...items);
    $('more').hidden = all || list.length <= SHOWN;
    $('more').textContent = `show all ${list.length}`;
  }

  async function look(p: Pocket) {
    clearTimeout(timer);
    if (!document.hidden) {
      const [coins, received, swaps, backs] = await Promise.all([
        o.net.payments(p.address).catch((err: Error): Utxo[] | null => {
          trouble = /behind/.test(err?.message ?? '') ? err.message : 'the network does not answer. trying again.';
          return null;
        }),
        o.net.received ? o.net.received(p.address).catch((): Received[] | null => null) : null,
        o.swap ? lookAtSwaps(o.swap, p.address) : pastSwaps(p.address),
        o.swap ? lookAtBacks(o.swap, o.net, p.address) : pastBacks(p.address),
      ]);
      if (stopped) return;
      if (coins) {
        known = true;
        const { ready, arriving } = balanceOf(coins);
        $('sum').textContent = amount(ready);
        $('state').textContent =
          arriving > 0n
            ? `${amount(arriving)} is arriving. it can be used after the next block, usually within a few minutes.`
            : ready > 0n
              ? '[x] loaded. you can save with one click.'
              : '[ ] empty. fill it once, then save with one click.';
        $('fill').textContent = ready + arriving > 0n ? 'add money' : `fill my ${NAME}`;
        $('out').hidden = ready === 0n;
      } else if (!known) $('sum').textContent = trouble;
      // An answer that is missing must not look like money that is missing.
      if (received || !list.length) list = topUps(swaps, received ?? [], backs);
      $('none').textContent = received
        ? list.length
          ? ''
          : 'nothing yet. every payment into it and every swap will be listed here.'
        : 'the payments could not be loaded from the network just now. trying again.';
      drawList();
    }
    if (!stopped) timer = setTimeout(() => void look(p), POLL_MS);
  }

  function draw() {
    clearTimeout(timer);
    closePanel?.();
    closePanel = null;
    const p = loadPocket();
    if (!p?.backedUp) {
      closePanel = mountPocket(el, {
        net: o.net,
        usd: o.usd,
        qr: o.qr,
        onlyOpen: true,
        onPocket: (made) => {
          if (made) queueMicrotask(() => !stopped && draw());
        },
      });
      return;
    }
    const other = otherOwner();
    el.innerHTML = `<div class="pocket-card"><p class="pocket-sum" data-k="sum">looking…</p><p data-k="state" role="status"></p>${other ? '<p class="small warn" data-k="other"></p>' : ''}
    <div class="pocket-acts"><a class="btn btn--solid" href="/pocket" data-k="fill">add money</a><a class="btn" href="/pocket" data-k="out" hidden>take it out</a></div>
    <h3>top-ups and swaps</h3><p class="small dim" data-k="none">looking…</p><ul class="moves" data-k="list"></ul><button class="link small" data-k="more" hidden></button></div>`;
    if (other) $('other').textContent = `! this ${NAME} was opened with another solana account, ${shortAddress(other)}. to switch, disconnect and connect again.`;
    $('more').onclick = () => {
      all = true;
      drawList();
    };
    void look(p);
  }

  draw();
  return () => {
    stopped = true;
    clearTimeout(timer);
    closePanel?.();
  };
}
