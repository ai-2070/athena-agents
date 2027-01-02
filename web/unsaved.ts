// Edits not saved yet: asks before leaving the page (a link, Esc, Back), showing another part of it, opening another
// project or closing the tab would drop them.
import { useCallback, useContext, useEffect, useRef } from 'react';
import { askToClose, confirmBox, refreshState, state } from './core.ts';
import { MayCloseContext } from './ui/overlays.tsx';

interface Draft {
  dirty: () => boolean;
  /** it stays as it is when another project is opened (Settings that aren't the project's) */
  stays: boolean;
  /** saved, deleted or given up: what comes next doesn't ask */
  settled: boolean;
}
const drafts = new Set<Draft>();
const unsaved = (all: Iterable<Draft> = drafts): boolean => [...all].some((d) => !d.settled && d.dirty());

/** Asks about edits that are about to be dropped. true: drop them. */
export const askToDrop = (text = 'You have changes that aren’t saved. Leave without saving them?', ok = 'Leave') =>
  confirmBox(text, { ok, danger: true });

let question: Promise<boolean> | null = null;
/** The question on screen, or a new one: two things that would drop the same edits ask once. */
const askOnce = (): Promise<boolean> => (question ??= askToDrop().finally(() => (question = null)));

/** Before showing something else in place of an editor on this page (another tab of Settings): asks if it has edits.
 *  false: leave it as it is. */
export const mayLeave = async (): Promise<boolean> => !unsaved() || (await askOnce());

/** Opens another project (go() sends it; undefined: it failed), after asking about edits that go with the one open now.
 *  undefined too when you stay: then nothing was sent. */
export async function switchProject<T>(go: () => Promise<T | undefined>): Promise<T | undefined> {
  const going = [...drafts].filter((d) => !d.stays);
  if (!unsaved(going)) return go();
  if (!(await askOnce())) return undefined;
  const before = state.data?.project?.id;
  // (not asked again on the way, by a page opened right after)
  for (const d of going) d.settled = true;
  try {
    return await go();
  } finally {
    await refreshState();
    // it didn't open: the edits are still here
    if (state.data?.project?.id === before) for (const d of going) d.settled = false;
  }
}

if (typeof window !== 'undefined')
  window.addEventListener('beforeunload', (e) => {
    if (!unsaved()) return;
    e.preventDefault();
    // (older browsers ask only when this is set)
    e.returnValue = true;
  });

/** While this editor is on the page, leaving it asks first when dirty() says there are edits. stays: opening another
 *  project doesn't drop them. Returns done(): what was typed is saved or deleted, so going on must not ask. */
export function useUnsaved(dirty: () => boolean, { stays = false }: { stays?: boolean } = {}): () => void {
  const latest = useRef(dirty);
  latest.current = dirty;
  const draft = useRef<Draft>({ dirty: () => latest.current(), stays, settled: false });
  useEffect(() => {
    const d = draft.current;
    drafts.add(d);
    return () => void drafts.delete(d);
  }, []);
  return useCallback(() => void (draft.current.settled = true), []);
}

/** For a form in a dialog (openModal): Esc, the X and a click outside ask first when dirty() says something typed would
 *  be lost. Its Cancel button and its close() after a save don't. Does nothing on a page. */
export function useDialogDraft(dirty: () => boolean): void {
  const latest = useRef(dirty);
  latest.current = dirty;
  const dialog = useContext(MayCloseContext);
  useEffect(() => {
    if (!dialog) return;
    dialog.current = () => !latest.current() || askToClose();
    return () => void (dialog.current = null);
  }, [dialog]);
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
export function watchPages(route: () => void, ask: () => Promise<boolean> = askOnce): () => void {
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
