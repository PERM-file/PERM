import { BASE_CHAIN_ID, USDC_BASE } from './x402';

/** A browser wallet, as EIP-1193 describes it. */
export interface Eip1193 {
  request(args: { method: string; params?: unknown[] }): Promise<unknown>;
}

export interface Wallet {
  name: string;
  provider: Eip1193;
}

interface Announce {
  info: { name: string; uuid: string; rdns?: string };
  provider: Eip1193;
}

/**
 * Finds the wallets installed in this browser. EIP-6963 lets each one announce
 * itself, so a visitor with several can choose; older wallets only set
 * window.ethereum.
 */
export async function findWallets(waitMs = 300): Promise<Wallet[]> {
  const found = new Map<string, Wallet>();
  const onAnnounce = (e: Event) => {
    const { info, provider } = (e as CustomEvent<Announce>).detail ?? {};
    if (info?.uuid && provider) found.set(info.uuid, { name: info.name, provider });
  };
  window.addEventListener('eip6963:announceProvider', onAnnounce);
  window.dispatchEvent(new Event('eip6963:requestProvider'));
  await new Promise((r) => setTimeout(r, waitMs));
  window.removeEventListener('eip6963:announceProvider', onAnnounce);

  const legacy = (window as unknown as { ethereum?: Eip1193 }).ethereum;
  if (found.size === 0 && legacy) found.set('legacy', { name: 'browser wallet', provider: legacy });
  return [...found.values()];
}

/** Wallets report a refusal as error code 4001. */
export const declined = (err: unknown) => (err as { code?: number })?.code === 4001;

export async function connect(w: Wallet): Promise<string> {
  const accounts = (await w.provider.request({ method: 'eth_requestAccounts' })) as string[];
  if (!accounts?.[0]) throw new Error('the wallet shared no account');
  return accounts[0];
}

const BASE_HEX = `0x${BASE_CHAIN_ID.toString(16)}`;

/** Switches the wallet to Base, adding the network first if the wallet does not know it. */
export async function useBase(w: Wallet): Promise<void> {
  const current = (await w.provider.request({ method: 'eth_chainId' })) as string;
  if (parseInt(current, 16) === BASE_CHAIN_ID) return;
  try {
    await w.provider.request({ method: 'wallet_switchEthereumChain', params: [{ chainId: BASE_HEX }] });
  } catch (err) {
    if ((err as { code?: number })?.code !== 4902) throw err;
    await w.provider.request({
      method: 'wallet_addEthereumChain',
      params: [
        {
          chainId: BASE_HEX,
          chainName: 'Base',
          nativeCurrency: { name: 'Ether', symbol: 'ETH', decimals: 18 },
          rpcUrls: ['https://mainnet.base.org'],
          blockExplorerUrls: ['https://basescan.org'],
        },
      ],
    });
  }
}

/** USDC balance on Base, in its smallest unit, read through the wallet itself. */
export async function usdcBalance(w: Wallet, owner: string): Promise<bigint> {
  const data = `0x70a08231${owner.slice(2).toLowerCase().padStart(64, '0')}`; // balanceOf(address)
  const out = (await w.provider.request({ method: 'eth_call', params: [{ to: USDC_BASE, data }, 'latest'] })) as string;
  return BigInt(out && out !== '0x' ? out : 0);
}

export async function signTypedData(w: Wallet, from: string, data: unknown): Promise<string> {
  const sig = (await w.provider.request({ method: 'eth_signTypedData_v4', params: [from, JSON.stringify(data)] })) as string;
  if (!/^0x[0-9a-fA-F]{130}$/.test(sig)) throw new Error('the wallet returned an unexpected signature');
  return sig;
}
