// @vitest-environment jsdom
// Leaving a page with edits not saved yet: asked once, for a link, Back and closing the tab.
// (jsdom has a real history: Back changes the address and its own state)
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createAppRoot } from '../../web/ui/root.tsx';
import { state } from '../../web/core.ts';
import { mayLeave, replaceAddress, replacePage, switchProject, useUnsaved, watchPages } from '../../web/unsaved.ts';
import type { AppState } from '../../shared/types.ts';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const settle = () => act(() => new Promise((r) => setTimeout(r, 40)));

let dirty: boolean;
let done: () => void;
let answer: (leave: boolean) => void;
let asked: number;
let shown: string[];
let stop: () => void;
let root: { unmount: () => void };
let stays: boolean;
function Editor() {
  done = useUnsaved(() => dirty, { stays });
  return null;
}
const draw = async () => {
  const r = createAppRoot(document.getElementById('view')!, { strict: true });
  await act(async () => r.render(<Editor />));
  root = r;
};
/** Would closing the tab ask? */
const unsavedStill = () => !window.dispatchEvent(new Event('beforeunload', { cancelable: true }));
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
  stays = false;
  await draw();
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

describe('opening another project', () => {
  const press = (label: string) =>
    act(async () =>
      [...document.querySelectorAll<HTMLButtonElement>('.modal button')].find((b) => b.textContent === label)!.click(),
    );
  const questions = () => document.querySelectorAll('.modal').length;
  const openProject = (id: string, ok = true) => {
    const sent: string[] = [];
    const answer = switchProject(async () => {
      sent.push(id);
      if (ok) open = id;
      return ok || undefined;
    });
    return { sent, answer };
  };
  let open: string;
  beforeEach(() => {
    document.body.insertAdjacentHTML('beforeend', '<div id="modal-root"></div><div id="toasts"></div>');
    open = 'p1';
    state.data = { project: { id: 'p1' }, projects: [] } as unknown as AppState;
    vi.stubGlobal(
      'fetch',
      async () =>
        new Response(JSON.stringify({ project: { id: open }, projects: [] }), {
          headers: { 'content-type': 'application/json' },
        }),
    );
  });
  afterEach(async () => {
    await act(() => new Promise((r) => setTimeout(r, 520)));
    vi.unstubAllGlobals();
    state.data = null;
  });

  it('sends nothing until you say so, and nothing at all when you stay', async () => {
    dirty = true;
    const { sent, answer } = openProject('p2');
    await settle();
    expect(questions()).toBe(1);
    expect(sent).toEqual([]);
    await press('Cancel');
    expect(await answer).toBeUndefined();
    expect(sent).toEqual([]);
    expect(await act(async () => unsavedStill())).toBe(true);
  });

  it('asks once: not again for the page that follows, but still when the project did not open', async () => {
    dirty = true;
    const failed = openProject('p2', false);
    await settle();
    await press('Leave');
    await settle();
    expect(failed.sent).toEqual(['p2']);
    expect(await failed.answer).toBeUndefined();
    expect(unsavedStill()).toBe(true);
    await act(() => new Promise((r) => setTimeout(r, 520)));
    const went = openProject('p2');
    await settle();
    await press('Leave');
    await settle();
    expect(await went.answer).toBe(true);
    await link('#/station2');
    expect(asked).toBe(0);
    expect(shown.at(-1)).toBe('#/station2');
  });

  it('does not ask when all is saved', async () => {
    const { sent, answer } = openProject('p2');
    expect(await answer).toBe(true);
    expect(sent).toEqual(['p2']);
    expect(questions()).toBe(0);
  });

  it('does not ask about what stays through it, which another page still does', async () => {
    stays = true;
    act(() => root.unmount());
    await draw();
    dirty = true;
    const { answer } = openProject('p2');
    expect(await answer).toBe(true);
    expect(questions()).toBe(0);
    const leave = mayLeave();
    await settle();
    expect(questions()).toBe(1);
    await press('Cancel');
    expect(await leave).toBe(false);
  });
});
