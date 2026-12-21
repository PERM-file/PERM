import { useCallback, useEffect, useState } from 'react';

export type Theme = 'day' | 'night';

const KEY = 'theme';
const THEME_COLOR: Record<Theme, string> = { day: '#ffffff', night: '#0b0b0b' };

function current(): Theme {
  return document.documentElement.dataset.theme === 'night' ? 'night' : 'day';
}

/** Day (white, black type) by default; night is opt-in and remembered. */
export function useTheme() {
  const [theme, setTheme] = useState<Theme>(current);

  useEffect(() => {
    const root = document.documentElement;
    if (theme === 'night') root.dataset.theme = 'night';
    else delete root.dataset.theme;
    document.querySelector<HTMLMetaElement>('meta[name=theme-color]')?.setAttribute('content', THEME_COLOR[theme]);
    try {
      localStorage.setItem(KEY, theme);
    } catch {
      // Private mode: the choice just won't persist.
    }
  }, [theme]);

  const toggle = useCallback(() => setTheme((t) => (t === 'day' ? 'night' : 'day')), []);
  return { theme, toggle };
}
