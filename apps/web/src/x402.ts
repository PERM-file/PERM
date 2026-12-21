/**
 * Paying Turbo for an Arweave upload with x402: the visitor's own wallet signs
 * one USDC "transfer with authorization" (EIP-3009) on Base. There is no gas to
 * pay and no approval left behind: the signature moves exactly the quoted
 * amount, once, to Turbo, and only within its time window.
 * Protocol: https://github.com/coinbase/x402 (version 1, scheme "exact").
 */

export const BASE_CHAIN_ID = 8453;
/** Circle's USDC on Base. */
export const USDC_BASE = '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913';
const USDC_DECIMALS = 6;

/** Largest item Turbo takes in one x402 request (100 MiB). */
export const X402_MAX_BYTES = 100 * 1024 * 1024;

const UPLOAD = 'https://upload.ardrive.io/v1';
export const X402_UPLOAD_URL = `${UPLOAD}/x402/upload/signed`;

export interface PaymentRequirements {
  scheme: 'exact';
  network: 'base';
  maxAmountRequired: string;
  payTo: string;
  asset: string;
  maxTimeoutSeconds: number;
  extra: { name: string; version: string };
}

export interface Authorization {
  from: string;
  to: string;
  value: string;
  validAfter: string;
  validBefore: string;
  nonce: string;
}

const isAddress = (s: unknown): s is string => typeof s === 'string' && /^0x[0-9a-fA-F]{40}$/.test(s);

/** Refuses anything but an exact USDC payment on Base, so a bad answer can never ask the wallet for more. */
export function checkRequirements(p: unknown): PaymentRequirements {
  const r = p as Partial<PaymentRequirements> | null;
  if (
    !r ||
    r.scheme !== 'exact' ||
    r.network !== 'base' ||
    typeof r.asset !== 'string' ||
    r.asset.toLowerCase() !== USDC_BASE.toLowerCase() ||
    !isAddress(r.payTo) ||
    typeof r.maxAmountRequired !== 'string' ||
    !/^[1-9][0-9]{0,15}$/.test(r.maxAmountRequired) ||
    typeof r.maxTimeoutSeconds !== 'number' ||
    r.extra?.name !== 'USD Coin' ||
    r.extra?.version !== '2'
  ) {
    throw new Error('the storage network asked for a payment PERM does not recognise');
  }
  return r as PaymentRequirements;
}

/** Turbo's exact price for an item of this many bytes, before anything is sent. */
export async function priceStorage(byteCount: number): Promise<PaymentRequirements> {
  const res = await fetch(`${UPLOAD}/price/x402/data-item/usdc-base/${byteCount}`);
  if (!res.ok) throw new Error(`the storage price is unavailable (${res.status})`);
  const body = (await res.json()) as { payment?: unknown };
  return checkRequirements(body.payment);
}

/** "0.035814" from "35814". */
export function formatUsdc(units: string): string {
  const v = BigInt(units);
  const whole = v / 10n ** BigInt(USDC_DECIMALS);
  const frac = (v % 10n ** BigInt(USDC_DECIMALS)).toString().padStart(USDC_DECIMALS, '0').replace(/0+$/, '');
  return frac ? `${whole}.${frac}` : `${whole}`;
}

export function newAuthorization(from: string, req: PaymentRequirements, nowSeconds = Math.floor(Date.now() / 1000)): Authorization {
  const nonce = crypto.getRandomValues(new Uint8Array(32));
  return {
    from,
    to: req.payTo,
    value: req.maxAmountRequired,
    // A little slack for clocks that run fast; the window closes when the quote does.
    validAfter: String(nowSeconds - 600),
    validBefore: String(nowSeconds + req.maxTimeoutSeconds),
    nonce: `0x${Array.from(nonce, (b) => b.toString(16).padStart(2, '0')).join('')}`,
  };
}

/** The EIP-712 message the wallet shows and signs (eth_signTypedData_v4). */
export function typedData(auth: Authorization, req: PaymentRequirements) {
  return {
    types: {
      EIP712Domain: [
        { name: 'name', type: 'string' },
        { name: 'version', type: 'string' },
        { name: 'chainId', type: 'uint256' },
        { name: 'verifyingContract', type: 'address' },
      ],
      TransferWithAuthorization: [
        { name: 'from', type: 'address' },
        { name: 'to', type: 'address' },
        { name: 'value', type: 'uint256' },
        { name: 'validAfter', type: 'uint256' },
        { name: 'validBefore', type: 'uint256' },
        { name: 'nonce', type: 'bytes32' },
      ],
    },
    primaryType: 'TransferWithAuthorization' as const,
    domain: {
      name: req.extra.name,
      version: req.extra.version,
      chainId: BASE_CHAIN_ID,
      verifyingContract: req.asset,
    },
    message: auth,
  };
}

/** The X-PAYMENT header: base64 JSON of the signed authorization. */
export function paymentHeader(auth: Authorization, signature: string): string {
  return btoa(
    JSON.stringify({
      x402Version: 1,
      scheme: 'exact',
      network: 'base',
      payload: { signature, authorization: auth },
    }),
  );
}
