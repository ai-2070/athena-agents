// The desktop app's window doesn't reliably open links in the browser itself (on macOS, links in new tabs did
// nothing). There a web link that opens a new tab or leaves the page goes to the server instead, which opens it in
// the default browser (files.openLink). In a browser nothing changes.
import { rpc } from './client/rpc.ts';
import { attempt, state } from './core.ts';

const onDesktop = (): boolean => !!state.data?.desktop;

/** The web link to open in the default browser for this address, or null: one that stays in the page (same place,
 *  same tab), isn't a web link (mailto:, blob:…) or doesn't parse. `newTab`: it opens a new tab or window. */
export function outsideUrl(
  href: string | null | undefined,
  newTab: boolean,
  here: string = location.href,
): string | null {
  if (!href) return null;
  let url: URL;
  try {
    url = new URL(href, here);
  } catch {
    return null;
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
  if (!newTab && url.origin === new URL(here).origin) return null;
  return url.href;
}

const openOutside = (url: string): void => void attempt(() => rpc.files.openLink({ url }));

/** In the desktop app, sends links that leave the page (clicked, or window.open) to the default browser.
 *  `open`: for tests. */
export function followDesktopLinks(win: Window = window, open: (url: string) => void = openOutside): void {
  // (after the page's own handlers: a link the app handles itself has its default prevented by then)
  const onClick = (e: MouseEvent) => {
    if (!onDesktop() || e.defaultPrevented) return;
    if (e.type === 'click' ? e.button !== 0 : e.button !== 1) return;
    const a = e.target instanceof Element ? e.target.closest('a[href]') : null;
    if (!(a instanceof HTMLAnchorElement) || a.hasAttribute('download')) return;
    // (a middle click or ⌘-click opens a new tab too)
    const newTab = a.target === '_blank' || e.type === 'auxclick' || e.metaKey || e.ctrlKey || e.shiftKey;
    const url = outsideUrl(a.getAttribute('href'), newTab, win.location.href);
    if (!url) return;
    e.preventDefault();
    open(url);
  };
  win.document.addEventListener('click', onClick);
  win.document.addEventListener('auxclick', onClick);
  const own = win.open.bind(win);
  win.open = (target?: string | URL, name?: string, features?: string) => {
    const url = onDesktop() && name !== '_self' ? outsideUrl(target?.toString(), true, win.location.href) : null;
    if (!url) return own(target, name, features);
    open(url);
    return null;
  };
}
