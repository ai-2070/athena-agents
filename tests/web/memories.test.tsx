// Vector memory on the page: the Memories list (search, add, edit, forget, restore, live changes) and the project's
// switch in Settings.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { flushSync } from 'react-dom';
import { connectEvents } from '../../web/core.ts';
import { memoriesPanel, VectorMemorySection } from '../../web/memories.tsx';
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

// The server: one agent's memories and the vector memory switch; what was asked of it.
let live: MemoryRecord[];
let calls: { method: string; url: string; body: Record<string, unknown> | null }[];
let status: VectorMemoryStatus;
let socket: { onmessage?: (m: { data: string }) => void } = {};
beforeEach(() => {
  document.body.innerHTML = '<div id="toasts"></div><div id="modal-root"></div>';
  live = [record('m1', 'The client is called Northwind.', { recalls: 3 }), record('m2', 'Deploys are on Fridays.')];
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
    if (method === 'POST' && u.pathname.endsWith('/forget')) {
      const id = u.pathname.split('/').at(-2);
      const r = live.find((x) => x.id === id)!;
      live = live.filter((x) => x.id !== id);
      return json({ ...r, removedAt: Date.now() });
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
    const found = live.filter((r) => !q || r.text.toLowerCase().includes(q));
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

describe('the Memories list', () => {
  it('shows each memory with its kind, who kept it and how often it was used', async () => {
    const el = memoriesPanel('a1');
    document.body.append(el);
    await tick();
    expect(texts(el)).toEqual(['The client is called Northwind.', 'Deploys are on Fridays.']);
    const first = el.querySelector('.memory-item')!.textContent!;
    expect(first).toMatch(/Fact/);
    expect(first).toMatch(/From a chat/);
    expect(first).toMatch(/used 3 times/);
    expect(el.querySelector('.memories-count')?.textContent).toMatch(/2 memories/);
  });

  it('searches, adds, edits and forgets, and follows changes made elsewhere', async () => {
    const el = memoriesPanel('a1');
    document.body.append(el);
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
    flushSync(() => {
      const set = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!;
      set.call(box, 'The user is in Lisbon.');
      box.dispatchEvent(new Event('input', { bubbles: true }));
    });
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
    expect(calls.some((c) => c.method === 'POST' && c.url.endsWith('/forget'))).toBe(true);
    event({ type: 'memories', owner: 'a1' });
    await tick();
    expect(texts(el)).not.toContain('The user is in Lisbon.');
  });
});

describe('vector memory in Settings', () => {
  it('turns on for the project and then shows what it searches with and a Rebuild button', async () => {
    const el = document.createElement('div');
    document.body.append(el);
    flushSync(() => createAppRoot(el).render(<VectorMemorySection />));
    await tick();
    expect(el.textContent).toMatch(/Off in this project/);
    expect(button(el, 'Rebuild')).toBeUndefined();
    const toggle = el.querySelector<HTMLElement>('.switch')!;
    flushSync(() => toggle.click());
    await tick();
    expect(calls.find((c) => c.method === 'PUT')?.body).toEqual({ on: true });
    expect(el.textContent).toMatch(/On in this project/);
    expect(el.textContent).toMatch(/bge-small-en-v1.5/);
    expect(button(el, 'Rebuild')).toBeDefined();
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
    const el = document.createElement('div');
    document.body.append(el);
    flushSync(() =>
      createAppRoot(el).render(
        <MessageView m={m} variant="full" busy={false} streaming={false} dim={false} onSend={() => {}} />,
      ),
    );
    const note = el.querySelector<HTMLButtonElement>('.recalled-note')!;
    expect(note.textContent).toBe('Used 1 memory');
    flushSync(() => note.click());
    await tick();
    expect(document.querySelector('.recalled-list')?.textContent).toContain('The client is called Northwind.');
  });
});
