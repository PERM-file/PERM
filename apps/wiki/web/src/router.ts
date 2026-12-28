/** Moves between pages without reloading. main.ts says what to show. */

let show: (path: string) => void = () => {};

export function startRouter(render: (path: string) => void) {
  show = render;
  addEventListener('popstate', () => show(location.pathname));
  document.addEventListener('click', (e) => {
    if (e.defaultPrevented || e.button || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    const a = (e.target as Element).closest<HTMLAnchorElement>('a[href]');
    const href = a?.getAttribute('href');
    if (!a || !href?.startsWith('/') || a.target) return;
    e.preventDefault();
    go(href);
  });
  show(location.pathname);
}

export function go(href: string, replace = false) {
  if (replace) history.replaceState(null, '', href);
  else if (href !== location.pathname + location.hash) history.pushState(null, '', href);
  show(location.pathname);
}
