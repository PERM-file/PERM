/** The name under an article: chosen by whoever makes it permanent, and public forever. */

export const MAX_NAME = 28;
export const ANONYMOUS = 'anonymous';
export const PROJECT = 'PERM';

export const tidyName = (name: string) =>
  name
    .normalize('NFKC')
    // Control, invisible and text-direction characters can make one name look like another.
    .replace(/[\p{C}\u115f\u1160\u3164]/gu, '')
    .replace(/\s+/g, ' ')
    .trim();

/** Why a name cannot be used, or null when it is fine. */
export function nameProblem(name: string): string | null {
  const n = tidyName(name);
  if ([...n].length > MAX_NAME) return `at most ${MAX_NAME} characters, please.`;
  // Letters of other alphabets that look like P, E, R and M count as those.
  const plain = n.replace(/[РрΡρ]/g, 'p').replace(/[ЕеΕε]/g, 'e').replace(/[МмΜ]/g, 'm').toLowerCase();
  if (/^perm(?![a-z])/.test(plain) || /perm[\s._-]*wiki/.test(plain)) return 'the name PERM is reserved.';
  if (/https?:|www\.|\.(com|io|xyz|fun|net|org|cx|wiki|app|gg|me|co)\b/i.test(n)) return 'links are not possible here.';
  return null;
}

/** What to show for a name read from a chain, where anyone can write anything. */
export function shownName(name: unknown): string {
  if (typeof name !== 'string') return ANONYMOUS;
  const n = tidyName(name);
  return n && !nameProblem(n) ? n : ANONYMOUS;
}
