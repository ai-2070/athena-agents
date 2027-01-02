// Vector memory on the page: the Memories list (search, add, edit, forget, restore, live changes) and the project's
// switch in Settings.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { flushSync } from 'react-dom';
import type { ReactNode } from 'react';
import { connectEvents } from '../../web/core.ts';
import { MemoriesPanel, VectorMemorySection, openMemories } from '../../web/memories.tsx';
import { createAppRoot } from '../../web/ui/root.tsx';
import type { MemoryListing, MemoryRecord, VectorMemoryStatus } from '../../shared/types.ts';

const tick = () => new Promise((r) => setTimeout(r, 20));

const record = (id: string, text: string, extra: Partial<MemoryRecord> = {}): MemoryRecord => ({
  id,
  owner: 'a1',
  text,
  category: 'fact',
  by: 'auto',
  hash: id,
  createdAt: Date.now() - 86_400_000,
  updatedAt: Date.now() - 86_400_000,
  ...extra,
});

// Each case's roots are taken down after it, so a later case's events never reach an earlier case's panels.
let roots: { unmount: () => void }[] = [];
function mount(node: ReactNode): HTMLElement {
  const el = document.createElement('div');
  document.body.append(el);
  const root = createAppRoot(el);
  roots.push(root);
  flushSync(() => root.render(node));
  return el;
}
afterEach(() => {
  for (const root of roots) root.unmount();
  roots = [];
});

// The server: one agent's memories (and those it forgot) and the vector memory switch; what was asked of it.
let live: MemoryRecord[];
let gone: MemoryRecord[];
let calls: { method: string; url: string; body: Record<string, unknown> | null }[];
let status: VectorMemoryStatus;
let socket: { onmessage?: (m: { data: string }) => void } = {};
beforeEach(() => {
  document.body.innerHTML = '<div id="toasts"></div><div id="modal-root"></div>';
  live = [record('m1', 'The client is called Northwind.', { recalls: 3 }), record('m2', 'Deploys are on Fridays.')];
  gone = [];
  calls = [];
  status = {
    on: false,
    embedder: { ready: false, model: 'bge-small-en-v1.5' },
    index: { ready: false, rows: 0 },
    owners: [],
  };
  vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
    const u = new URL(String(url), 'http://x');
    const method = init?.method || 'GET';
    const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : null;
    calls.push({ method, url: u.pathname + u.search, body });
    const json = (v: unknown) => new Response(JSON.stringify(v), { status: 200 });
    if (u.pathname.endsWith('/vector-memory')) {
      if (method === 'PUT') status = { ...status, on: body?.on === true, index: { ready: true, rows: 2 } };
      return json(status);
    }
    if (method === 'POST' && u.pathname.endsWith('/vector-memory/index')) {
      status = { ...status, embedder: { ready: true, model: 'bge-small-en-v1.5' }, index: { ready: true, rows: 2 } };
      return json(status);
    }
    if (method === 'POST' && u.pathname.endsWith('/forget')) {
      const id = u.pathname.split('/').at(-2);
      const r = { ...live.find((x) => x.id === id)!, removedAt: Date.now() };
      live = live.filter((x) => x.id !== id);
      gone = [r, ...gone];
      return json(r);
    }
    if (method === 'POST' && u.pathname.endsWith('/restore')) {
      const id = u.pathname.split('/').at(-2);
      const { removedAt: _, ...r } = gone.find((x) => x.id === id)!;
      gone = gone.filter((x) => x.id !== id);
      live = [r, ...live];
      return json(r);
    }
    if (method === 'POST' && u.pathname.endsWith('/memories/a1')) {
      const r = record('m3', String(body?.text), { by: 'user', category: body?.category as MemoryRecord['category'] });
      live = [r, ...live];
      return json(r);
    }
    if (method === 'PUT') {
      const id = u.pathname.split('/').at(-1);
      live = live.map((x) => (x.id === id ? { ...x, text: String(body?.text) } : x));
      return json(live.find((x) => x.id === id));
    }
    const q = (u.searchParams.get('query') || '').toLowerCase();
    const shown = u.searchParams.get('show') === 'removed' ? gone : live;
    const found = shown.filter((r) => !q || r.text.toLowerCase().includes(q));
    const listing: MemoryListing = {
      owner: 'a1',
      name: 'Writer',
      records: found,
      total: found.length,
      live: live.length,
    };
    return json(listing);
  });
  vi.stubGlobal(
    'WebSocket',
    class {
      constructor() {
        socket = this as unknown as typeof socket;
      }
    },
  );
  connectEvents();
});
const event = (ev: Record<string, unknown>) => socket.onmessage?.({ data: JSON.stringify({ ts: Date.now(), ...ev }) });
const button = (root: HTMLElement, label: string) =>
  Array.from(root.querySelectorAll('button')).find((b) => b.textContent?.trim().includes(label)) as HTMLButtonElement;
const texts = (root: HTMLElement) => Array.from(root.querySelectorAll('.memory-item p')).map((p) => p.textContent);
const type = (box: HTMLTextAreaElement, text: string) =>
  flushSync(() => {
    const set = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!;
    set.call(box, text);
    box.dispatchEvent(new Event('input', { bubbles: true }));
  });
const enter = (box: HTMLElement, isComposing = false) =>
  flushSync(() => box.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', isComposing, bubbles: true })));

describe('the Memories list', () => {
  it('shows each memory with its kind, who kept it and how often it was used', async () => {
    const el = mount(<MemoriesPanel owner="a1" />);
    await tick();
    expect(texts(el)).toEqual(['The client is called Northwind.', 'Deploys are on Fridays.']);
    const first = el.querySelector('.memory-item')!.textContent!;
    expect(first).toMatch(/Fact/);
    expect(first).toMatch(/From a chat/);
    expect(first).toMatch(/used 3 times/);
    expect(el.querySelector('.memories-count')?.textContent).toMatch(/2 memories/);
  });

  it('Esc while editing one leaves the edit, not the window it is in', async () => {
    openMemories('a1', 'Writer');
    await tick();
    await tick();
    const win = document.querySelector<HTMLElement>('.modal')!;
    flushSync(() => button(win, 'Edit').click());
    await tick();
    const box = win.querySelector<HTMLTextAreaElement>('textarea[aria-label="The memory"]')!;
    flushSync(
      () => void box.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })),
    );
    await new Promise((r) => setTimeout(r, 600));
    expect(document.querySelector('.modal .memory-item')).not.toBeNull();
    expect(win.querySelector('textarea[aria-label="The memory"]')).toBeNull();
  });

  it('searches, adds and forgets, and follows changes made elsewhere', async () => {
    const el = mount(<MemoriesPanel owner="a1" />);
    await tick();
    const search = el.querySelector<HTMLInputElement>('input[type="search"]')!;
    flushSync(() => {
      const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
      set.call(search, 'deploy');
      search.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await tick();
    expect(calls.at(-1)?.url).toMatch(/query=deploy/);
    expect(texts(el)).toEqual(['Deploys are on Fridays.']);
    flushSync(() => button(el, '✕')?.click());
    await tick();

    const box = el.querySelector<HTMLTextAreaElement>('textarea[aria-label="A new memory"]')!;
    type(box, 'The user is in Lisbon.');
    flushSync(() => button(el, 'Add').click());
    await tick();
    expect(calls.find((c) => c.method === 'POST' && c.url.endsWith('/memories/a1'))?.body).toEqual({
      text: 'The user is in Lisbon.',
      category: 'fact',
    });
    event({ type: 'memories', owner: 'a1' });
    await tick();
    expect(texts(el)).toContain('The user is in Lisbon.');

    flushSync(() => button(el, 'Forget').click());
    await tick();
    expect(calls.some((c) => c.method === 'POST' && c.url.endsWith('/memories/a1/m3/forget'))).toBe(true);
    event({ type: 'memories', owner: 'a1' });
    await tick();
    expect(texts(el)).not.toContain('The user is in Lisbon.');
  });

  it('edits a memory, and never saves while a word is still being composed', async () => {
    const el = mount(<MemoriesPanel owner="a1" />);
    await tick();
    flushSync(() => button(el, 'Edit').click());
    const box = el.querySelector<HTMLTextAreaElement>('textarea[aria-label="The memory"]')!;
    expect(box.value).toBe('The client is called Northwind.');
    type(box, 'The client is called Northwind Traders.');
    // (Enter that picks a candidate in an input method isn't a save)
    enter(box, true);
    await tick();
    expect(calls.some((c) => c.method === 'PUT')).toBe(false);
    enter(box);
    await tick();
    const put = calls.find((c) => c.method === 'PUT');
    expect(put?.url).toMatch(/\/memories\/a1\/m1$/);
    expect(put?.body).toEqual({ text: 'The client is called Northwind Traders.' });
    expect(el.querySelector('textarea[aria-label="The memory"]')).toBeNull();
    event({ type: 'memories', owner: 'a1' });
    await tick();
    expect(texts(el)).toContain('The client is called Northwind Traders.');
  });

  it('adds a memory as the kind you pick', async () => {
    const el = mount(<MemoriesPanel owner="a1" />);
    await tick();
    flushSync(() => el.querySelector<HTMLButtonElement>('[aria-label="Kind"]')!.click());
    await tick();
    const option = Array.from(document.querySelectorAll<HTMLElement>('[role="option"]')).find(
      (o) => o.textContent?.trim() === 'Decision',
    )!;
    flushSync(() => option.click());
    await tick();
    const box = el.querySelector<HTMLTextAreaElement>('textarea[aria-label="A new memory"]')!;
    type(box, 'We ship on Fridays.');
    enter(box);
    await tick();
    expect(calls.find((c) => c.method === 'POST')?.body).toEqual({ text: 'We ship on Fridays.', category: 'decision' });
  });

  it('adds nothing on Enter while a word is still being composed', async () => {
    const el = mount(<MemoriesPanel owner="a1" />);
    await tick();
    const box = el.querySelector<HTMLTextAreaElement>('textarea[aria-label="A new memory"]')!;
    type(box, 'The user is in Kyoto.');
    enter(box, true);
    await tick();
    expect(calls.some((c) => c.method === 'POST')).toBe(false);
    enter(box);
    await tick();
    expect(calls.find((c) => c.method === 'POST')?.body).toEqual({ text: 'The user is in Kyoto.', category: 'fact' });
  });

  it('restores a forgotten memory from Forgotten', async () => {
    const el = mount(<MemoriesPanel owner="a1" />);
    await tick();
    flushSync(() => button(el, 'Forget').click());
    await tick();
    flushSync(() => button(el, 'Forgotten').click());
    await tick();
    expect(calls.at(-1)?.url).toMatch(/show=removed/);
    expect(texts(el)).toEqual(['The client is called Northwind.']);
    expect(el.querySelector('.memory-item')?.textContent).toMatch(/forgotten/);
    flushSync(() => button(el, 'Restore').click());
    await tick();
    expect(calls.some((c) => c.method === 'POST' && c.url.endsWith('/memories/a1/m1/restore'))).toBe(true);
    event({ type: 'memories', owner: 'a1' });
    await tick();
    expect(texts(el)).toEqual([]);
    flushSync(() => button(el, 'Remembered').click());
    await tick();
    expect(texts(el)).toContain('The client is called Northwind.');
  });
});

describe('vector memory in Settings', () => {
  it('turns on for the project, then shows what it searches with, and Rebuild makes the index again', async () => {
    const el = mount(<VectorMemorySection />);
    await tick();
    expect(el.textContent).toMatch(/Off in this project/);
    expect(button(el, 'Rebuild')).toBeUndefined();
    const toggle = el.querySelector<HTMLElement>('.switch')!;
    flushSync(() => toggle.click());
    await tick();
    expect(calls.find((c) => c.method === 'PUT')?.body).toEqual({ on: true });
    expect(el.textContent).toMatch(/On in this project/);
    expect(el.textContent).toMatch(/bge-small-en-v1.5, loads when first needed/);

    flushSync(() => button(el, 'Rebuild').click());
    await tick();
    expect(calls.filter((c) => c.method === 'POST').map((c) => c.url)).toEqual(['/api/vector-memory/index']);
    // (what it answered is shown: the model is loaded now)
    expect(el.textContent).toMatch(/Searches by meaning and by words \(bge-small-en-v1.5\)/);
    expect(document.getElementById('toasts')?.textContent).toMatch(/Rebuilt the search index/);
  });
});

describe('"Used 3 memories" under a message', () => {
  it('comes with the message that had memories recalled, and shows the memories when clicked', async () => {
    const { toUIMessages } = await import('../../web/chat/messages.ts');
    const { MessageView } = await import('../../web/chat/parts.tsx');
    const [m] = toUIMessages([{ type: 'user', text: 'Write the report', recalled: [{ id: 'm1', owner: 'a1' }] }]);
    expect(m.metadata?.recalled).toEqual([{ id: 'm1', owner: 'a1' }]);
    expect(toUIMessages([{ type: 'user', text: 'Hi' }])[0].metadata?.recalled).toBeUndefined();
    vi.stubGlobal('fetch', async () => new Response(JSON.stringify(live[0])));
    const el = mount(<MessageView m={m} variant="full" busy={false} streaming={false} dim={false} onSend={() => {}} />);
    const note = el.querySelector<HTMLButtonElement>('.recalled-note')!;
    expect(note.textContent).toBe('Used 1 memory');
    flushSync(() => note.click());
    await tick();
    expect(document.querySelector('.recalled-list')?.textContent).toContain('The client is called Northwind.');
  });
});
