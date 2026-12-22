/**
 * The safety check's results, kept apart from the scanner so the page can
 * load the scanner only once a file is dropped.
 *
 * - block: storing is not offered. The free proof (fingerprint only) still is.
 * - warn:  storing needs the visitor to confirm they have looked.
 * - info:  shown, nothing to confirm.
 */
export type Level = 'block' | 'warn' | 'info';

export interface Finding {
  level: Level;
  id: string;
  /** One plain sentence for the visitor. */
  text: string;
  /** Offered when PERM can make a clean copy, such as without photo metadata. */
  fix?: 'strip-metadata';
}

/** What storing is waiting on, or null when the check is clear. */
export function hold(findings: Finding[] | null, confirmed: boolean): string | null {
  if (!findings) return 'running the safety check…';
  if (findings.some((f) => f.level === 'block')) return 'not offered for this file. see the safety check above.';
  if (findings.some((f) => f.level === 'warn') && !confirmed) return 'confirm the safety check above first.';
  return null;
}
