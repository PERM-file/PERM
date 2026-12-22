import { keccak_256 } from '@noble/hashes/sha3.js';
import { bytesToHex, hexToBytes } from '@noble/hashes/utils.js';
import { describe, expect, it } from 'vitest';
import {
  USDC_BASE,
  checkRequirements,
  formatUsdc,
  newAuthorization,
  paymentHeader,
  typedData,
  type PaymentRequirements,
} from '../src/x402';

/** Read from USDC on Base (eth_call to DOMAIN_SEPARATOR() and TRANSFER_WITH_AUTHORIZATION_TYPEHASH()). */
const ONCHAIN = {
  domainSeparator: '02fa7265e7c5d81118673727957699e4d68f74cd74b7db77da710fe8a2c7834f',
  transferTypeHash: '7c7c6cdb67a18743f49ec6fa9b35f50d52ed05cbed4cc592e13b44501c1a2267',
};

/** As Turbo's price endpoint returns it for a 1 MiB item. */
const REQ: PaymentRequirements = {
  scheme: 'exact',
  network: 'base',
  maxAmountRequired: '35814',
  payTo: '0x6A0A10FFD285c971B841bee8892878c0d583Bf67',
  asset: USDC_BASE,
  maxTimeoutSeconds: 3600,
  extra: { name: 'USD Coin', version: '2' },
};

const enc = new TextEncoder();
const k = (b: Uint8Array) => keccak_256(b);
const word = (n: bigint) => hexToBytes(n.toString(16).padStart(64, '0'));
const encodeType = (name: string, fields: { name: string; type: string }[]) =>
  `${name}(${fields.map((f) => `${f.type} ${f.name}`).join(',')})`;

describe('x402 payment for Turbo', () => {
  const data = typedData(newAuthorization('0x000000000000000000000000000000000000dEaD', REQ), REQ);

  it('asks the wallet to sign for the real USDC contract on Base', () => {
    // EIP-712 domain separator, rebuilt from exactly what the wallet receives.
    const typeHash = k(enc.encode(encodeType('EIP712Domain', data.types.EIP712Domain)));
    const separator = k(
      new Uint8Array([
        ...typeHash,
        ...k(enc.encode(data.domain.name)),
        ...k(enc.encode(data.domain.version)),
        ...word(BigInt(data.domain.chainId)),
        ...word(BigInt(data.domain.verifyingContract)),
      ]),
    );
    expect(bytesToHex(separator)).toBe(ONCHAIN.domainSeparator);
  });

  it('uses the exact EIP-3009 message type the contract checks', () => {
    const t = encodeType('TransferWithAuthorization', data.types.TransferWithAuthorization);
    expect(bytesToHex(k(enc.encode(t)))).toBe(ONCHAIN.transferTypeHash);
  });

  it('authorizes exactly the quoted amount to the payee, once, for a limited time', () => {
    const auth = newAuthorization('0x000000000000000000000000000000000000dEaD', REQ, 1_000_000);
    expect(auth.to).toBe(REQ.payTo);
    expect(auth.value).toBe('35814');
    expect(auth.validAfter).toBe('999400');
    expect(auth.validBefore).toBe('1003600');
    expect(auth.nonce).toMatch(/^0x[0-9a-f]{64}$/);
    expect(newAuthorization(auth.from, REQ).nonce).not.toBe(auth.nonce);
  });

  it('sends the payment as the x402 header the service expects', () => {
    const auth = newAuthorization('0x000000000000000000000000000000000000dEaD', REQ);
    const header = JSON.parse(atob(paymentHeader(auth, `0x${'ab'.repeat(65)}`)));
    expect(header).toEqual({
      x402Version: 1,
      scheme: 'exact',
      network: 'base',
      payload: { signature: `0x${'ab'.repeat(65)}`, authorization: auth },
    });
  });

  it('refuses any payment request that is not exact USDC on Base', () => {
    expect(checkRequirements(REQ)).toEqual(REQ);
    const bad: Partial<PaymentRequirements>[] = [
      { network: 'base-sepolia' as 'base' },
      { asset: '0x0000000000000000000000000000000000000001' },
      { scheme: 'upto' as 'exact' },
      { maxAmountRequired: '0' },
      { maxAmountRequired: '-5' },
      { maxAmountRequired: '1e9' },
      { payTo: 'not-an-address' },
      { extra: { name: 'Fake Coin', version: '2' } },
    ];
    for (const b of bad) expect(() => checkRequirements({ ...REQ, ...b })).toThrow();
    expect(() => checkRequirements(null)).toThrow();
  });

  it('shows USDC amounts without rounding', () => {
    expect(formatUsdc('35814')).toBe('0.035814');
    expect(formatUsdc('10000')).toBe('0.01');
    expect(formatUsdc('3429830')).toBe('3.42983');
    expect(formatUsdc('2000000')).toBe('2');
  });
});
