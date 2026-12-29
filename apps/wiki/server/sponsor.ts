import { checkAddress, isTaproot } from '@perm/inscribe';

/**
 * The wallet that keeps inscriptions for sponsors. It has to be its own: what
 * lands on one of the project's addresses is shown as made by the project,
 * and the sponsor's name would be lost.
 */
export function sponsorAddress(value: string | undefined, project: string[]): { address?: string; problem?: string } {
  const address = value?.trim().toLowerCase();
  if (!address) return {};
  try {
    checkAddress('litecoin', address);
  } catch {
    return { problem: 'it is not a litecoin address' };
  }
  if (!isTaproot('litecoin', address)) return { problem: 'it is not a taproot address (ltc1p…)' };
  if (project.some((p) => p.toLowerCase() === address)) return { problem: 'it is one of PERM_ADDRESSES, and must be a different one' };
  return { address };
}
