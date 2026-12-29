import { expect, it } from 'vitest';
import { troubleOf } from '../shared/trouble';

it("sorts the network's refusals by what the visitor can do", () => {
  const code = (message: string) => troubleOf(`sendrawtransaction RPC error: {"code":-26,"message":"${message}"}`, 400).code;
  expect(code('too-long-mempool-chain, exceeds descendant size limit for tx 00 [limit: 101000]')).toBe('BLOCK');
  expect(code('min relay fee not met, 10 < 97736')).toBe('FEE');
  expect(code('mempool min fee not met')).toBe('FEE');
  expect(code('bad-txns-inputs-missingorspent')).toBe('SPENT');
  expect(code('dust')).toBe('REFUSED');
});

it('offers the money back at once only when waiting may not help', () => {
  const stuck = (status: number | null, message = '') => troubleOf(message, status).stuck;
  for (const status of [0, 429, 502, 503]) expect(stuck(status), String(status)).toBe(false);
  expect(stuck(409)).toBe(true);
  expect(stuck(400, 'min relay fee not met')).toBe(true);
  expect(troubleOf('"Bat" does not match its fingerprint. nothing was sent', null).code).toBe('MISMATCH');
  expect(troubleOf('strange', null)).toMatchObject({ code: 'OTHER', what: 'strange' });
});
