/** Whether the guide was closed once in this browser. Apart from the guide itself, which loads only when it opens. */

const KEY = 'perm.guide.v1';

/** What the guide can be asked about, next to where it comes up. */
export type GuideTopic = 'pay' | 'pocket';

/** True until then. False where the browser remembers nothing: the guide would come back every time. */
export function firstVisit(): boolean {
  try {
    if (localStorage.getItem(KEY)) return false;
    localStorage.setItem(`${KEY}.try`, '1');
    localStorage.removeItem(`${KEY}.try`);
    return true;
  } catch {
    return false;
  }
}

export function guideSeen() {
  try {
    localStorage.setItem(KEY, 'seen');
  } catch {
    // Then it never opened by itself either.
  }
}

/**
 * Buttons with a `data-guide` open the guide: from the start when it is empty,
 * or at a topic. Returns how to stop listening.
 */
export function onGuideButton(open: (about?: GuideTopic) => void): () => void {
  const click = (e: MouseEvent) => {
    const about = (e.target as Element).closest?.<HTMLElement>('[data-guide]')?.dataset.guide;
    if (about !== undefined) open(about === 'pay' || about === 'pocket' ? about : undefined);
  };
  document.addEventListener('click', click);
  return () => document.removeEventListener('click', click);
}
