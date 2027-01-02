// The routine editor (React around the plain-DOM @ menu): mentioning, saving, running, the runs list.
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { connectEvents, state } from '../../web/core.ts';
import * as routines from '../../web/views/routines.tsx';
import type { AppState } from '../../shared/types.ts';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const settle = (ms = 30) => act(() => new Promise((r) => setTimeout(r, ms)));

let requests: { method: string; url: string; body: unknown }[];
let el: HTMLElement;
const routine = {
  id: 'r1',
  name: 'Morning news',
  description: '',
  text: 'Find news.',
  schedule: { type: 'none' },
  enabled: true,
  mentions: [],
};
const run = {
  id: 'run1',
  routineId: 'r1',
  status: 'done',
  trigger: 'manual',
  createdAt: Date.now(),
  skills: [],
  targets: [{ kind: 'agent', id: 'a1', name: 'Writer', status: 'done', chatId: 'c1', output: '**Three stories.**' }],
};

let runsData: unknown[];
// what was changed elsewhere since
let elsewhere: object;
// the server's events, sent by the test
let socket: { onmessage?: (m: { data: string }) => void } = {};
const serverEvent = (ev: object) => act(async () => socket.onmessage?.({ data: JSON.stringify({ ts: 0, ...ev }) }));
beforeEach(() => {
  document.body.innerHTML = '<div id="modal-root"></div><div id="toasts"></div><section id="view"></section>';
  el = document.getElementById('view')!;
  requests = [];
  runsData = [run];
  elsewhere = {};
  vi.stubGlobal(
    'WebSocket',
    class {
      constructor() {
        socket = this as typeof socket;
      }
    },
  );
  connectEvents();
  state.data = { agents: [{ id: 'a1', name: 'Writer', emoji: '✍️', specialty: 'Posts' }] } as unknown as AppState;
  vi.stubGlobal('fetch', async (url: string, init: RequestInit = {}) => {
    const method = init.method || 'GET';
    const body = init.body ? JSON.parse(String(init.body)) : null;
    requests.push({ method, url, body });
    const json = (v: unknown) => new Response(JSON.stringify(v));
    if (url === '/api/routines/r1' && method === 'GET') return json({ ...routine, ...elsewhere });
    if (url === '/api/routines/r1' && method === 'PUT')
      return json({ ...routine, ...elsewhere, ...body, mentions: [] });
    if (url === '/api/routines' && method === 'GET')
      return json([
        { ...routine, schedule: { type: 'daily', times: ['09:00', '15:30'], days: [1, 3] }, enabled: true },
        { ...routine, id: 'r3', name: 'By hand' },
      ]);
    if (url === '/api/routines' && method === 'POST') return json({ ...routine, ...body, id: 'r2', mentions: [] });
    if (url.startsWith('/api/routine-runs')) return json(runsData);
    if (url.startsWith('/api/skills')) return json({ skills: [], claude: [] });
    if (url.startsWith('/api/webhooks-setup'))
      return json({ on: false, listening: false, port: 4801, publicUrl: '', error: null });
    if (url.startsWith('/api/webhooks')) return json([]);
    return json(
      url.includes('/workflows')
        ? [{ id: 't1', name: 'Content Team', members: ['a1'], description: '' }]
        : { ok: true },
    );
  });
});
afterEach(() => {
  act(() => routines.unmount());
  vi.unstubAllGlobals();
  document.querySelectorAll('.rt-menu').forEach((m) => m.remove());
});

const open = async () => {
  await act(async () => routines.render(el, ['r1']));
  await settle(200);
};
const btn = (text: string) =>
  [...el.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent === text)!;
// a run's open/close button
const toggleOf = (entry: HTMLElement) => entry.querySelector<HTMLButtonElement>('button[aria-expanded]')!;
const typeInto = (ta: HTMLTextAreaElement, text: string) =>
  act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(ta, text);
    ta.setSelectionRange(text.length, text.length);
    ta.dispatchEvent(new Event('input', { bubbles: true }));
  });

describe('the routine editor', () => {
  it('@ offers agents to mention; picking one puts it in the text and under "Who does it"', async () => {
    await open();
    const ta = el.querySelector<HTMLTextAreaElement>('textarea[aria-label="What to do"]')!;
    ta.focus();
    await typeInto(ta, 'Ask @Wr');
    const menu = document.querySelector('.rt-menu')!;
    expect([...menu.querySelectorAll('.rt-menu-item')].map((b) => b.textContent)).toEqual(['✍️WriterPosts']);
    await act(async () =>
      ta.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })),
    );
    expect(ta.value).toBe('Ask @Writer ');
    // shown as a pill, like in a team chat's message box
    expect(ta.hidden).toBe(true);
    expect(
      el.querySelector('[contenteditable="true"][aria-label="What to do"] [data-mention="@Writer"]'),
    ).not.toBeNull();
    expect(el.querySelector('.rt-who')!.textContent).toContain('Writer');
    expect(btn('Save').disabled).toBe(false);
  });

  it('saves what you changed, and Run now saves first', async () => {
    await open();
    const name = [...el.querySelectorAll('label.field')]
      .find((f) => f.textContent?.startsWith('Name'))!
      .querySelector('input')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(name, 'Evening news');
      name.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => btn('Run now').click());
    await settle();
    const calls = requests.filter((r) => r.method !== 'GET').map((r) => `${r.method} ${r.url}`);
    expect(calls).toEqual(['PUT /api/routines/r1', 'POST /api/routines/r1/run']);
    expect(requests.find((r) => r.method === 'PUT')!.body).toEqual({ name: 'Evening news' });
    expect(requests.find((r) => r.url === '/api/routines/r1/run')!.body).toEqual({ input: '' });
  });

  it('a new routine is a draft: nothing is saved until it has something to do, and Run now waits', async () => {
    await act(async () => routines.render(el, ['new']));
    await settle(100);
    expect(btn('Save').disabled).toBe(true);
    expect(btn('Run now').disabled).toBe(true);
    expect(el.textContent).not.toContain('Delete routine');
    // a draft has no runs of its own: it never asks for every routine's
    expect(requests.some((r) => r.url.startsWith('/api/routine-runs'))).toBe(false);
    expect(el.querySelector('aside')!.textContent).toContain('Not saved yet');
    const ta = el.querySelector<HTMLTextAreaElement>('textarea[aria-label="What to do"]')!;
    await typeInto(ta, '   ');
    expect(btn('Save').disabled).toBe(true);
    await typeInto(ta, 'Find news.');
    expect(btn('Save').disabled).toBe(false);
    await act(async () => btn('Save').click());
    await settle();
    expect(requests.filter((r) => r.method !== 'GET').map((r) => `${r.method} ${r.url}`)).toEqual([
      'POST /api/routines',
    ]);
    expect(requests.find((r) => r.method === 'POST')!.body).toMatchObject({ name: 'New routine', text: 'Find news.' });
    expect(location.hash).toBe('#/routines/r2');
  });

  it('a new routine from a team on the Station starts with that team mentioned', async () => {
    location.hash = '#/routines/new?team=t1';
    await act(async () => routines.render(el, ['new']));
    await settle(100);
    expect(el.querySelector<HTMLTextAreaElement>('textarea[aria-label="What to do"]')!.value).toBe('@Content Team ');
    expect(el.querySelector('[data-mention="@Content Team"]')).not.toBeNull();
    location.hash = '';
  });

  it('shows its state at the side: on, how it runs, and the last run', async () => {
    await open();
    const side = el.querySelector('aside')!;
    expect(side.textContent).toContain('Routine on');
    expect(side.textContent).toContain('It runs when you press Run now.');
    expect(side.textContent).toContain('Last run');
    expect(side.textContent).toContain('Done');
    expect([...side.querySelectorAll('button')].some((b) => b.textContent === 'Run now')).toBe(true);
  });

  it('follows a change made elsewhere, and a save leaves it alone', async () => {
    await open();
    const ta = el.querySelector<HTMLTextAreaElement>('textarea[aria-label="What to do"]')!;
    await typeInto(ta, 'Find more news.');
    // (the Brain switches it off and has it run at seven)
    elsewhere = { enabled: false, schedule: { type: 'daily', times: ['07:00'] } };
    await serverEvent({ type: 'routines', id: 'r1' });
    await settle();
    expect(el.querySelector('[role="switch"]')!.getAttribute('aria-checked')).toBe('false');
    expect(el.querySelector('[data-time-picker]')!.textContent).toContain('07:00 AM');
    expect(ta.value).toBe('Find more news.');
    await act(async () => btn('Save').click());
    await settle();
    expect(requests.find((r) => r.method === 'PUT')!.body).toEqual({ text: 'Find more news.' });
    expect(btn('Save').disabled).toBe(true);
  });

  it('keeps what you type while it saves, as not saved yet', async () => {
    const ok = globalThis.fetch;
    vi.stubGlobal('fetch', async (url: string, init: RequestInit = {}) => {
      const answer = await ok(url, init);
      if (init.method === 'PUT') await new Promise((r) => setTimeout(r, 15));
      return answer;
    });
    await open();
    const ta = el.querySelector<HTMLTextAreaElement>('textarea[aria-label="What to do"]')!;
    await typeInto(ta, 'Find more news.');
    await act(async () => btn('Save').click());
    await typeInto(ta, 'Find more news today.');
    await settle();
    expect(ta.value).toBe('Find more news today.');
    expect(el.textContent).toContain('Unsaved changes');
  });

  it('the list shows the routines of another project once it is opened', async () => {
    state.data = { ...state.data!, project: { id: 'p1' } } as unknown as AppState;
    await act(async () => routines.render(el, []));
    await settle(100);
    const lists = () => requests.filter((r) => r.method === 'GET' && r.url === '/api/routines').length;
    const before = lists();
    await act(async () => {
      state.data = { ...state.data!, project: { id: 'p2' } } as unknown as AppState;
      for (const fn of state.listeners) fn(state.data);
    });
    await settle(100);
    expect(lists()).toBeGreaterThan(before);
  });

  it('has one routine switch and saves daily times without a separate schedule switch', async () => {
    await open();
    expect(el.querySelectorAll('[role="switch"]')).toHaveLength(1);
    const daily = [...el.querySelectorAll<HTMLButtonElement>('.seg button')].find((b) => b.textContent === 'Daily')!;
    await act(async () => daily.click());
    expect(el.querySelector('[data-time-picker]')).not.toBeNull();
    expect(el.querySelectorAll('[role="switch"]')).toHaveLength(1);
    await act(async () => btn('Add time').click());
    expect(el.querySelectorAll('[data-time-picker]')).toHaveLength(2);
    await act(async () => btn('Save').click());
    await settle();
    expect(requests.filter((r) => r.method === 'PUT').at(-1)!.body).toMatchObject({
      schedule: { type: 'daily', times: ['09:00', '10:00'] },
    });
  });

  it('can remove a daily time while keeping the other time', async () => {
    await open();
    await act(async () =>
      [...el.querySelectorAll<HTMLButtonElement>('.seg button')].find((b) => b.textContent === 'Daily')!.click(),
    );
    await act(async () => btn('Add time').click());
    await act(async () => el.querySelector<HTMLButtonElement>('[aria-label="Remove time 1"]')!.click());
    expect(el.querySelectorAll('[data-time-picker]')).toHaveLength(1);
    expect(el.querySelector('[data-time-picker]')!.textContent).toContain('10:00 AM');
    expect(el.querySelector<HTMLButtonElement>('[aria-label="Remove time 1"]')!.disabled).toBe(true);
    await act(async () => btn('Save').click());
    await settle();
    expect(requests.filter((r) => r.method === 'PUT').at(-1)!.body).toMatchObject({
      schedule: { type: 'daily', times: ['10:00'] },
    });
  });

  it('on the list, every routine has an on/off switch that saves just that, and off blocks Run', async () => {
    await act(async () => routines.render(el, []));
    await settle(100);
    const cards = [...el.querySelectorAll<HTMLElement>('.skill-name')].map(
      (a) => a.parentElement!.parentElement!.parentElement!,
    );
    expect(cards.map((c) => c.querySelectorAll('[role="switch"]').length)).toEqual([1, 1]);
    const runBtn = (c: HTMLElement) =>
      [...c.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent?.trim() === 'Run')!;
    expect(runBtn(cards[0]).disabled).toBe(false);
    expect(cards[0].textContent).toContain('Daily (Mon, Wed) at 9AM, 3:30PM');
    expect(cards[1].textContent).toContain('Run by hand');
    await act(async () => cards[0].querySelector<HTMLElement>('.toggle-text')!.click());
    await settle();
    expect(requests.filter((r) => r.method === 'PUT').map((r) => [r.url, r.body])).toEqual([
      ['/api/routines/r1', { enabled: false }],
    ]);
    expect(runBtn(cards[0]).disabled).toBe(true);
    expect(cards[0].textContent).toContain('Switched off');
    expect(cards[0].textContent).toContain('Daily (Mon, Wed) at 9AM, 3:30PM');
  });

  it('the editor has a Routine on/off switch beside Save; off saves at once and blocks Run now', async () => {
    await open();
    const sw = el.querySelector<HTMLElement>('[role="switch"]')!;
    expect(sw.getAttribute('aria-checked')).toBe('true');
    await act(async () =>
      [...el.querySelectorAll<HTMLElement>('.toggle-text')].find((t) => t.textContent === 'Routine on')!.click(),
    );
    await settle();
    expect(requests.filter((r) => r.method === 'PUT').at(-1)!.body).toEqual({ enabled: false });
    expect(btn('Run now').disabled).toBe(true);
  });

  it('lists its runs, the newest open, with what each agent did', async () => {
    await open();
    const entry = el.querySelector<HTMLElement>('[data-run]')!;
    expect(toggleOf(entry).getAttribute('aria-expanded')).toBe('true');
    expect(entry.textContent).toContain('Three stories.');
    expect(entry.querySelector('strong')?.textContent).toBe('Three stories.');
    expect(entry.querySelector('a[href="#/agents/a1/c1"]')).not.toBeNull();
  });

  it('says how long a run took, and who did it', async () => {
    runsData = [{ ...run, createdAt: Date.now() - 65_000, finishedAt: Date.now() }];
    await open();
    const summary = toggleOf(el.querySelector<HTMLElement>('[data-run]')!);
    expect(summary.textContent).toContain('Done');
    expect(summary.textContent).toContain('Run by hand');
    expect(summary.textContent).toContain('took 1m 5s');
    expect(summary.querySelector('[aria-label="Writer"]')).not.toBeNull();
    expect([routines.runTook(800), routines.runTook(42_000), routines.runTook(3_725_000)]).toEqual([
      '1s',
      '42s',
      '1h 2m',
    ]);
  });

  it('keeps run details usable while stopping a running entry', async () => {
    runsData = [
      { ...run, id: 'running1', status: 'running', targets: [{ ...run.targets[0], status: 'running' }] },
      { ...run, id: 'running2', status: 'running' },
    ];
    await open();
    const entries = () => [...el.querySelectorAll<HTMLElement>('[data-run]')];
    const opened = () => entries().map((entry) => toggleOf(entry).getAttribute('aria-expanded'));
    expect(opened()).toEqual(['true', 'false']);
    const stop = [...entries()[0].parentElement!.querySelectorAll<HTMLButtonElement>('button')].find(
      (b) => b.textContent === 'Stop',
    )!;
    await act(async () => stop.click());
    expect(requests.some((r) => r.method === 'POST' && r.url === '/api/routine-runs/running1/stop')).toBe(true);
    expect(opened()).toEqual(['true', 'false']);
    await act(async () => toggleOf(entries()[1]).click());
    await settle();
    expect(opened()).toEqual(['true', 'true']);
    expect(entries()[1].textContent).toContain('Three stories.');
    // and closes again
    await act(async () => toggleOf(entries()[0]).click());
    await settle(300);
    expect(opened()).toEqual(['false', 'true']);
  });
});
