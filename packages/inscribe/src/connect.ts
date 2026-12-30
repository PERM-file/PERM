import { base58 } from '@scure/base';
import { forgetAccount, loadAccount, saveAccount, type Account } from './account';
import { declinedInWallet, findCoinWallets } from './coinwallet';
import { checkAddress } from './ordinals';
import { forgetPocket, loadPocket, POCKET } from './pocket';
import { findSolanaWallets, watchSolanaWallets } from './solana';

/**
 * The window where a wallet is chosen, the same on both sites. It asks a
 * wallet for its address and for nothing else. Opening the pocket needs a
 * signature, so that is a step of its own, explained where it happens.
 */

export interface ConnectOptions {
  /** Whether this site offers a pocket. */
  pocket: boolean;
  /** Why this address can't be somebody's own, or null. */
  refuse?: (address: string) => string | null;
}

/** What each wallet offers to people who don't have it here. */
const SOLANA_APPS = [
  { name: 'Phantom', get: 'https://phantom.com/download', open: (page: string, site: string) => `https://phantom.com/ul/browse/${page}?ref=${site}` },
  { name: 'Solflare', get: 'https://solflare.com/download', open: (page: string, site: string) => `https://solflare.com/ul/v1/browse/${page}?ref=${site}` },
];
const LITESCRIBE = 'https://chromewebstore.google.com/detail/litescribe-wallet/ajofhbfomojicfifgoeeimefklkfdkfn';

/** Shows the window. It closes itself once there is an account. */
export function openConnect(o: ConnectOptions) {
  document.querySelector('dialog.connect')?.remove();
  const box = document.createElement('dialog');
  box.className = 'connect';
  box.setAttribute('aria-labelledby', 'connect-title');
  box.innerHTML = `<div class="connect-top"><h2 id="connect-title">connect your wallet</h2><button class="btn" data-c="close">close</button></div>
  <p>to see what you made permanent${o.pocket ? `, and what is in your ${POCKET.name}` : ''}. this only shares your address: nothing to sign, nothing to pay.</p>
  <div class="connect-part"><h3>solana</h3><p class="dim small">for paying with SOL. your inscriptions are written on litecoin and kept in your ${POCKET.name}.</p><div class="connect-list" data-c="solana"></div></div>
  <div class="connect-part"><h3>litecoin</h3><p class="dim small">for a wallet that keeps the inscriptions itself.</p><div class="connect-list" data-c="litecoin"></div>
  <details><summary>or enter a litecoin address</summary><form class="connect-typed"><label class="field"><span class="small">the address your inscriptions were sent to</span><input type="text" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="ltc1p…"></label><button class="btn">look at it</button></form></details></div>
  ${o.pocket ? `<p class="small">no wallet at all? <a href="/pocket" data-c="pocket">use a ${POCKET.name} with a backup file</a>.</p>` : ''}
  <p class="small" data-c="said" role="status"></p><p class="small status--err" data-c="problem" role="alert"></p>`;
  const $ = <T extends HTMLElement = HTMLElement>(name: string) => box.querySelector<T>(`[data-c="${name}"]`)!;
  let busy = false;

  const done = (account: Account) => {
    if (!saveAccount(account)) throw new Error('this browser does not let the page remember your address.');
    box.close();
  };
  const ask = async (name: string, address: () => Promise<Account>) => {
    if (busy) return;
    busy = true;
    $('problem').textContent = '';
    $('said').textContent = `please look at ${name}…`;
    try {
      const account = await address();
      if (box.open) done(account);
    } catch (err) {
      $('problem').textContent = declinedInWallet(err) ? 'you declined in your wallet. nothing was shared.' : `! ${(err as Error).message}`;
    } finally {
      busy = false;
      $('said').textContent = '';
    }
  };
  const litecoin = (address: string, name: string): Account => {
    checkAddress('litecoin', address);
    const no = o.refuse?.(address.trim());
    if (no) throw new Error(no);
    return { kind: 'litecoin', name, address: address.trim(), ...(name ? {} : { viewing: true }) };
  };

  const button = (label: string, run: () => void) => {
    const b = document.createElement('button');
    b.className = 'btn btn--solid';
    // Names come from the wallets: text, never markup.
    b.textContent = label;
    b.onclick = run;
    return b;
  };
  const link = (label: string, href: string) => {
    const a = document.createElement('a');
    a.className = 'btn';
    a.textContent = label;
    a.href = href;
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
    return a;
  };
  const phone = matchMedia('(pointer:coarse)').matches;
  const draw = () => {
    const solana = findSolanaWallets();
    $('solana').replaceChildren(
      ...(solana.length
        ? solana.map((w) => button(w.name, () => void ask(w.name, async () => ({ kind: 'solana', name: w.name, address: base58.encode((await w.connect()).publicKey) }))))
        : SOLANA_APPS.map((a) =>
            phone ? link(`open in ${a.name}`, a.open(encodeURIComponent(location.origin + location.pathname), encodeURIComponent(location.origin))) : link(`get ${a.name}`, a.get),
          )),
    );
    const coins = findCoinWallets('litecoin');
    $('litecoin').replaceChildren(
      ...(coins.length
        ? coins.map((w) =>
            button(w.name, () =>
              void ask(w.name, async () => {
                const { ordinals, payment } = await w.addresses();
                return litecoin(ordinals ?? payment ?? '', w.name);
              }),
            ),
          )
        : phone
          ? []
          : [link('get LiteScribe', LITESCRIBE)]),
    );
  };
  draw();
  const unwatch = watchSolanaWallets(() => !busy && draw());

  box.querySelector('form')!.onsubmit = (e) => {
    e.preventDefault();
    try {
      done(litecoin(box.querySelector('input')!.value, ''));
    } catch (err) {
      $('problem').textContent = `! ${(err as Error).message}`;
    }
  };
  $('close').onclick = () => box.close();
  if (o.pocket) $('pocket').addEventListener('click', () => box.close());
  // A click beside the window lands on the dialog itself.
  box.onclick = (e) => {
    if (e.target === box) box.close();
  };
  box.onclose = () => {
    unwatch();
    box.remove();
  };
  document.body.append(box);
  box.showModal();
}

/**
 * Forgets the address. A pocket that a wallet opens again is closed with it, so
 * that no key stays behind; one with a backup file stays, because this browser
 * may hold its only copy.
 */
export function disconnect() {
  if (loadPocket()?.wallet) forgetPocket();
  forgetAccount();
}

/** Litecoin addresses where this visitor's inscriptions are kept. */
export function keptAt(): string[] {
  const account = loadAccount();
  const pocket = loadPocket();
  return [...new Set([...(account?.kind === 'litecoin' ? [account.address] : []), ...(pocket?.backedUp ? [pocket.keep] : [])])];
}

/** The pocket in this browser was opened with another account of the visitor. */
export function otherOwner(): string | null {
  const account = loadAccount();
  const owner = loadPocket()?.account;
  return account?.kind === 'solana' && owner && owner !== account.address ? owner : null;
}
