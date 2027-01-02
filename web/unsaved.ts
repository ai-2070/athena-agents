// Edits not saved yet: asks before leaving the page (a link, Esc, Back) or closing the tab would drop them.
import { useCallback, useEffect, useRef } from 'react';
import { confirmBox } from './core.ts';

const drafts = new Set<() => boolean>();
const unsaved = (): boolean => [...drafts].some((dirty) => dirty());

/** Asks about edits that are about to be dropped. true: drop them. */
export const askToDrop = (text = 'You have changes that aren’t saved. Leave without saving them?', ok = 'Leave') =>
  confirmBox(text, { ok, danger: true });

if (typeof window !== 'undefined')
  window.addEventListener('beforeunload', (e) => {
    if (!unsaved()) return;
    e.preventDefault();
    // (older browsers ask only when this is set)
    e.returnValue = true;
  });

/** While this editor is on the page, leaving it asks first when dirty() says there are edits. Returns done(): what was
 *  typed is saved or deleted, so going on must not ask. */
export function useUnsaved(dirty: () => boolean): () => void {
  const latest = useRef(dirty);
  latest.current = dirty;
  const settled = useRef(false);
  useEffect(() => {
    const ask = () => !settled.current && latest.current();
    drafts.add(ask);
    return () => void drafts.delete(ask);
  }, []);
  return useCallback(() => void (settled.current = true), []);
}

// ---------- going to another page ----------
const hashOf = (url: string): string => (url.includes('#') ? url.slice(url.indexOf('#')) : '');

/** The address becomes this one, in the same place of the browser's history (which keeps its number: see watchPages).
 *  The page on screen stays. */
export const replaceAddress = (hash: string): void => history.replaceState(history.state, '', hash);
/** Goes to another page in place of this one: Back leads past it. */
export function replacePage(hash: string): void {
  const oldURL = location.href;
  replaceAddress(hash);
  window.dispatchEvent(new HashChangeEvent('hashchange', { oldURL, newURL: location.href }));
}

/** Calls route() for every new address (#/…), after asking when the page has unsaved edits. Staying goes back to the
 *  page's own place in the browser's history, so Back and Forward still lead where they did: each place is numbered,
 *  since nothing else tells a new link from Back. Returns how to stop. */
export function watchPages(route: () => void, ask: () => Promise<boolean> = askToDrop): () => void {
  const placeNow = (): number | undefined => (history.state as { place?: number } | null)?.place;
  const number = (place: number) => history.replaceState({ ...(history.state as object | null), place }, '');
  // the place the address is at, and the one the page on screen belongs to
  let at = placeNow() ?? 0;
  let page = at;
  let asking = false;
  let goingBackTo: string | null = null;
  number(at);
  const onHash = async (e: HashChangeEvent) => {
    const place = placeNow();
    // (a new link has no number yet)
    at = place ?? at + 1;
    if (place === undefined) number(at);
    // going back to the page that stayed: it is already there
    const back = goingBackTo;
    goingBackTo = null;
    if (back !== null && location.hash === back) return void (page = at);
    // (moved again while it asks: the answer is about wherever that ends)
    if (asking) return;
    if (unsaved()) {
      const from = hashOf(e.oldURL);
      asking = true;
      const leave = await ask().finally(() => (asking = false));
      if (location.hash === from) return void (page = at);
      if (!leave) {
        // (the same place under another address: go(0) would load the page again)
        if (page === at) return void (location.hash = from);
        goingBackTo = from;
        return history.go(page - at);
      }
    }
    page = at;
    route();
  };
  const listener = (e: HashChangeEvent) => void onHash(e);
  window.addEventListener('hashchange', listener);
  return () => window.removeEventListener('hashchange', listener);
}
