// @vitest-environment jsdom
// Leaving a page with edits not saved yet: asked once, for a link, Back and closing the tab.
// (jsdom has a real history: Back changes the address and its own state)
import { act } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createAppRoot } from '../../web/ui/root.tsx';
import { replaceAddress, replacePage, useUnsaved, watchPages } from '../../web/unsaved.ts';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const settle = () => act(() => new Promise((r) => setTimeout(r, 40)));

let dirty: boolean;
let done: () => void;
let answer: (leave: boolean) => void;
let asked: number;
let shown: string[];
let stop: () => void;
let root: { unmount: () => void };
const go = async (move: () => void) => {
  move();
  await settle();
};
const link = (hash: string) => go(() => void (location.hash = hash));
const back = () => go(() => history.back());
const say = (leave: boolean) => go(() => answer(leave));

beforeEach(async () => {
  document.body.innerHTML = '<div id="view"></div>';
  history.replaceState(null, '', '#/station');
  dirty = false;
  asked = 0;
  shown = [];
  stop = watchPages(
    () => shown.push(location.hash),
    () => (asked++, new Promise((r) => (answer = r))),
  );
  function Editor() {
    done = useUnsaved(() => dirty);
    return null;
  }
  const r = createAppRoot(document.getElementById('view')!, { strict: true });
  await act(async () => r.render(<Editor />));
  root = r;
});
afterEach(() => {
  stop();
  act(() => root.unmount());
  vi.restoreAllMocks();
});

it('shows the next page at once when everything is saved', async () => {
  await link('#/agents');
  await link('#/agents/a1/edit');
  await back();
  expect(shown).toEqual(['#/agents', '#/agents/a1/edit', '#/agents']);
  expect(asked).toBe(0);
});

it('a link asks: staying keeps the page and its place, leaving goes on', async () => {
  await link('#/agents');
  await link('#/agents/a1/edit');
  dirty = true;
  await link('#/tasks');
  expect(asked).toBe(1);
  expect(shown.at(-1)).toBe('#/agents/a1/edit');
  await say(false);
  expect(location.hash).toBe('#/agents/a1/edit');
  expect(shown).toHaveLength(2);
  await link('#/tasks');
  await say(true);
  expect(asked).toBe(2);
  expect(shown.at(-1)).toBe('#/tasks');
});

it('Back asks too, and after staying it still leads where it did', async () => {
  await link('#/agents');
  await link('#/agents/a1/edit');
  dirty = true;
  await back();
  expect(asked).toBe(1);
  await say(false);
  expect(location.hash).toBe('#/agents/a1/edit');
  expect(asked).toBe(1);
  dirty = false;
  await back();
  expect(location.hash).toBe('#/agents');
  await back();
  expect(location.hash).toBe('#/station');
  expect(shown.slice(2)).toEqual(['#/agents', '#/station']);
});

it('a page that took the place of another keeps its number, so staying comes back to the right one', async () => {
  await link('#/agents');
  await link('#/agents/a1/edit');
  // (the chat page goes on to the agent's latest chat)
  await link('#/agents/a1');
  await go(() => replacePage('#/agents/a1/c1'));
  expect(shown.at(-1)).toBe('#/agents/a1/c1');
  await back();
  expect(location.hash).toBe('#/agents/a1/edit');
  dirty = true;
  await go(() => history.forward());
  expect(asked).toBe(1);
  await say(false);
  expect(location.hash).toBe('#/agents/a1/edit');
  dirty = false;
  await go(() => history.forward());
  expect(location.hash).toBe('#/agents/a1/c1');
  // (an address tidied on the page that stays: nothing is drawn, and it keeps its number too)
  const drawn = shown.length;
  await go(() => replaceAddress('#/agents/a1/c1?x'));
  expect(shown).toHaveLength(drawn);
  expect((history.state as { place: number }).place).toBe(3);
});

it('asks once, however often you move while it asks', async () => {
  await link('#/agents');
  dirty = true;
  await link('#/tasks');
  await back();
  expect(location.hash).toBe('#/agents');
  await say(true);
  expect(asked).toBe(1);
  // (it ended where it was: nothing to draw again)
  expect(shown).toEqual(['#/agents']);
});

it('does not ask once it is saved or deleted', async () => {
  dirty = true;
  act(() => done());
  await link('#/agents');
  expect(asked).toBe(0);
  expect(shown).toEqual(['#/agents']);
});

it('the browser asks before the tab closes, only with edits', () => {
  const asks = () => !window.dispatchEvent(new Event('beforeunload', { cancelable: true }));
  expect(asks()).toBe(false);
  dirty = true;
  expect(asks()).toBe(true);
});
