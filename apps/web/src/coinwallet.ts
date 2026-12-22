import type { Chain } from './ordinals';

/**
 * Bitcoin and Litecoin browser wallets, through the providers they inject.
 * PERM only asks for addresses and for one payment to an address it shows;
 * it never asks a wallet to sign anything else. Paying by hand from any
 * wallet works just as well: the page watches the address either way.
 */

export interface CoinWallet {
  id: 'xverse' | 'unisat' | 'leather' | 'litescribe';
  name: string;
  /** The visitor's addresses: ordinals (taproot) to receive, payment to pay from. */
  addresses(): Promise<{ ordinals?: string; payment?: string }>;
  /** Pay an exact amount (sats or litoshis) to one address. Resolves with the txid. */
  send(address: string, amount: bigint): Promise<string>;
}

interface RpcProvider {
  request(method: string, params?: unknown): Promise<unknown>;
}

interface UnisatLike {
  requestAccounts(): Promise<string[]>;
  getChain?(): Promise<{ enum: string }>;
  switchChain?(chain: string): Promise<unknown>;
  getNetwork?(): Promise<string>;
  switchNetwork?(network: string): Promise<unknown>;
  sendBitcoin(to: string, amount: number, options?: { feeRate?: number }): Promise<string>;
}

type Win = Window & {
  unisat?: UnisatLike;
  litescribe?: UnisatLike;
  XverseProviders?: { BitcoinProvider?: RpcProvider };
  BitcoinProvider?: RpcProvider;
  LeatherProvider?: RpcProvider;
};

const w = () => window as Win;

/** Sats and litoshis always fit a JS number: 21e14 < 2^53. */
const asNumber = (amount: bigint) => {
  if (amount <= 0n || amount > BigInt(Number.MAX_SAFE_INTEGER)) throw new Error('invalid amount');
  return Number(amount);
};

class WalletError extends Error {
  constructor(
    message: string,
    readonly code?: number,
  ) {
    super(message);
  }
}

/** JSON-RPC replies arrive as `{result}` or `{error}`, and some wallets throw the envelope. */
async function rpc<T>(p: RpcProvider, method: string, params?: unknown): Promise<T> {
  let res: unknown;
  try {
    res = await p.request(method, params);
  } catch (err) {
    const e = (err as { error?: { code?: number; message?: string } }).error ?? (err as { code?: number; message?: string });
    throw new WalletError(e?.message ?? String(err), e?.code);
  }
  const env = res as { result?: T; error?: { code?: number; message?: string } };
  if (env && typeof env === 'object' && 'error' in env && env.error) {
    throw new WalletError(env.error.message ?? 'wallet error', env.error.code);
  }
  return (env && typeof env === 'object' && 'result' in env ? env.result : res) as T;
}

/** Xverse's provider, the sats-connect protocol. */
function xverse(p: RpcProvider): CoinWallet {
  type Addr = { address: string; purpose: string };
  return {
    id: 'xverse',
    name: 'Xverse',
    async addresses() {
      const message = 'PERM needs your address to send the inscription to.';
      let list: Addr[];
      try {
        const r = await rpc<{ addresses: Addr[] }>(p, 'wallet_connect', { addresses: ['ordinals', 'payment'], message });
        list = r.addresses;
      } catch (err) {
        // Older versions only know getAccounts.
        if (declinedInWallet(err)) throw err;
        list = await rpc<Addr[]>(p, 'getAccounts', { purposes: ['ordinals', 'payment'], message });
      }
      return {
        ordinals: list.find((a) => a.purpose === 'ordinals')?.address,
        payment: list.find((a) => a.purpose === 'payment')?.address,
      };
    },
    async send(address, amount) {
      const r = await rpc<{ txid: string }>(p, 'sendTransfer', { recipients: [{ address, amount: asNumber(amount) }] });
      return r.txid;
    },
  };
}

function leather(p: RpcProvider): CoinWallet {
  type Addr = { symbol?: string; type?: string; address: string };
  return {
    id: 'leather',
    name: 'Leather',
    async addresses() {
      const r = await rpc<{ addresses: Addr[] }>(p, 'getAddresses');
      const btc = r.addresses.filter((a) => a.symbol === 'BTC');
      return {
        ordinals: btc.find((a) => a.type === 'p2tr')?.address,
        payment: btc.find((a) => a.type === 'p2wpkh')?.address,
      };
    },
    async send(address, amount) {
      const r = await rpc<{ txid?: string }>(p, 'sendTransfer', {
        recipients: [{ address, amount: amount.toString() }],
        network: 'mainnet',
      });
      if (!r.txid) throw new Error('the wallet did not send the payment');
      return r.txid;
    },
  };
}

/** UniSat and its Litecoin fork LiteScribe share one API: a single active address. */
function unisatLike(u: UnisatLike, id: 'unisat' | 'litescribe'): CoinWallet {
  const call = async <T>(f: () => Promise<T>): Promise<T> => {
    try {
      return await f();
    } catch (err) {
      const e = err as { code?: number; message?: string };
      throw new WalletError(e?.message ?? String(err), e?.code);
    }
  };
  const mainnet = async () => {
    if (id === 'unisat' && u.getChain && u.switchChain) {
      const c = await u.getChain();
      if (c.enum !== 'BITCOIN_MAINNET') await u.switchChain('BITCOIN_MAINNET');
    } else if (u.getNetwork && u.switchNetwork && (await u.getNetwork()) !== 'livenet') {
      await u.switchNetwork('livenet');
    }
  };
  return {
    id,
    name: id === 'unisat' ? 'UniSat' : 'LiteScribe',
    async addresses() {
      const [address] = await call(() => u.requestAccounts());
      await call(mainnet);
      return { ordinals: address, payment: address };
    },
    async send(address, amount) {
      await call(mainnet);
      return call(() => u.sendBitcoin(address, asNumber(amount)));
    },
  };
}

/** Wallets installed in this browser that can pay on this chain. */
export function findCoinWallets(chain: Chain): CoinWallet[] {
  const win = w();
  const out: CoinWallet[] = [];
  if (chain === 'bitcoin') {
    const x = win.XverseProviders?.BitcoinProvider ?? win.BitcoinProvider;
    if (x?.request) out.push(xverse(x));
    if (win.unisat?.requestAccounts) out.push(unisatLike(win.unisat, 'unisat'));
    if (win.LeatherProvider?.request) out.push(leather(win.LeatherProvider));
  } else if (win.litescribe?.requestAccounts) {
    out.push(unisatLike(win.litescribe, 'litescribe'));
  }
  return out;
}

/** The visitor said no in their wallet: 4001 (UniSat, Leather), -32000 (Xverse). */
export function declinedInWallet(err: unknown): boolean {
  const code = (err as { code?: number })?.code;
  if (code === 4001 || code === -32000) return true;
  return /reject|denied|cancel/i.test((err as Error)?.message ?? '');
}
