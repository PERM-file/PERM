/** What one piece costs, close enough to show before the exact amount is worked out. */

/** Sent to the maker's own address with each inscription, in litoshis. */
export const POSTAGE = 10_000;

/** Litoshis for the network. File data counts a quarter; every 520 bytes need 3 more. */
export function networkFee(bytes: number, pieces: number, feeRate: number): number {
  return Math.ceil((pieces * 330 + (bytes * 523) / 520 / 4) * feeRate);
}
