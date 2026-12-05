// Changing a message, asking for an answer again, the < 2/3 > arrows and Fork from here in an agent chat
// (web/chat/versions.ts, MessageBar.tsx, ChatView.tsx), in a simulated page with a fake server.
import { act } from 'react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { UIMessageChunk } from 'ai';
import { connectEvents, state } from '../../web/core.ts';
import { attachTray } from '../../web/attach.tsx';
import { mountChat } from '../../web/chat/mount.tsx';
import { toUIMessages } from '../../web/chat/messages.ts';
import { barSig, before, messageBars } from '../../web/chat/versions.ts';
import type { MountedChat } from '../../web/chat/mount.tsx';
import type { AppState, Chat, ChatForkInfo, ChatItem } from '../../shared/types.ts';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

class FakeSocket {
  static last: FakeSocket | null = null;
  onmessage: ((m: { data: string }) => void) | null = null;
  onclose: (() => void) | null = null;
  onopen: (() => void) | null = null;
  constructor() {
    FakeSocket.last = this;
  }
}

/** A UI message stream the test writes into, as the server would. */
function uiStream() {
  const enc = new TextEncoder();
  let ctl!: ReadableStreamDefaultController<Uint8Array>;
  const body = new ReadableStream<Uint8Array>({ start: (c) => void (ctl = c) });
  return {
    response: () =>
      new Response(body, { headers: { 'content-type': 'text/event-stream', 'x-vercel-ai-ui-message-stream': 'v1' } }),
    push: (c: UIMessageChunk) => ctl.enqueue(enc.encode(`data: ${JSON.stringify(c)}\n\n`)),
    end: () => {
      ctl.enqueue(enc.encode('event: done\n\n'));
      ctl.close();
    },
    abort: () => {
      try {
        ctl.error(new DOMException('The operation was aborted.', 'AbortError'));
      } catch {
        /* already done */
      }
    },
  };
}

const SAVED: ChatItem[] = [
  { type: 'user', text: 'Name a color' },
  { type: 'assistant', text: 'Red.' },
  { type: 'meta', text: '$0.0010 · 20 from cache' },
  { type: 'user', text: 'Another one' },
  { type: 'tool', id: 't1', name: 'palette', args: {}, result: 'ok', status: 'done' },
  { type: 'assistant', text: 'Blue.' },
];
let chat: Chat & { versions: ChatForkInfo[] };
let requests: { method: string; url: string; body: Record<string, unknown> }[];
let sendStream: ReturnType<typeof uiStream> | null;
/** while set, the server takes this long to switch versions */
let switchingFor: Promise<void> | null = null;
const settle = () => act(() => new Promise((r) => setTimeout(r, 40)));

beforeAll(() => {
  vi.stubGlobal('WebSocket', FakeSocket);
  connectEvents();
});
beforeEach(() => {
  chat = {
    id: 'c1',
    agentId: 'a1',
    title: 'Colors',
    items: structuredClone(SAVED),
    sessionId: null,
    createdAt: 0,
    updatedAt: 0,
    versions: [],
  };
  requests = [];
  sendStream = null;
  switchingFor = null;
  document.body.append(Object.assign(document.createElement('div'), { id: 'toasts' }));
  state.data = { runs: [], approvals: [], agents: [] } as unknown as AppState;
  vi.stubGlobal('fetch', async (url: string, init: RequestInit = {}) => {
    const method = init.method || 'GET';
    const body = init.body ? JSON.parse(String(init.body)) : {};
    requests.push({ method, url, body });
    const json = (v: unknown) => new Response(JSON.stringify(v), { headers: { 'content-type': 'application/json' } });
    if (url === '/api/agents/a1/chats/c1' && method === 'GET') return json(chat);
    if (url === '/api/state') return json(state.data);
    if (url === '/api/agents/a1/chats/c1/stream' && method === 'POST') {
      const s = (sendStream = uiStream());
      init.signal?.addEventListener('abort', () => s.abort());
      return s.response();
    }
    if (url === '/api/agents/a1/chats/c1/stream' && method === 'GET') return new Response(null, { status: 204 });
    if (url === '/api/agents/a1/chats/c1/fork')
      return json({ ...chat, id: 'c2', title: 'Colors (fork)', items: chat.items.slice(0, 3) });
    if (url === '/api/agents/a1/chats/c1/versions') {
      if (switchingFor) await switchingFor;
      return json({ ok: true });
    }
    if (url === '/api/agents/a1/commands') return json([]);
    return json({});
  });
});
let mounted: MountedChat | null = null;
afterEach(() => {
  act(() => mounted?.destroy());
  mounted = null;
  document.body.innerHTML = '';
});

async function open(onFork?: (c: Chat) => void): Promise<HTMLElement> {
  const el = document.createElement('div');
  document.body.append(el);
  await act(async () => {
    mounted = mountChat(el, { agent: { id: 'a1', name: 'Painter' }, chatId: 'c1', tray: attachTray(), onFork });
  });
  await settle();
  return el;
}
const bars = (el: HTMLElement) => [...el.querySelectorAll<HTMLElement>('.msg-bar')];
const press = (b: Element | null | undefined) => act(async () => (b as HTMLElement).click());
const sent = () => requests.filter((r) => r.method === 'POST' && r.url.endsWith('/stream')).map((r) => r.body);

describe('where the actions go', () => {
  it('under your messages and the end of each answer; not under another agent’s message', () => {
    const items: ChatItem[] = [
      ...SAVED,
      { type: 'user', text: 'From the lead', from: 'Lead' },
      { type: 'assistant', text: 'Done.' },
      { type: 'user', text: 'Unanswered' },
    ];
    const messages = toUIMessages(items);
    const versions: ChatForkInfo[] = [
      { at: 3, kind: 'edit', count: 2, current: 1 },
      { at: 1, kind: 'answer', count: 3, current: 0 },
    ];
    const got = [...messageBars(messages, versions).entries()].map(([id, b]) => ({ id, ...b }));
    expect(got).toEqual([
      { id: 'm-0', kind: 'user', seq: 0, last: false, text: 'Name a color' },
      // (the usage line isn't a message: a fork from here ends at the next message's place)
      { id: 'm-1', kind: 'answer', seq: 0, fork: versions[1], upto: 3, last: false, text: 'Red.' },
      { id: 'm-3', kind: 'user', seq: 3, fork: versions[0], last: false, text: 'Another one' },
      { id: 'm-5', kind: 'answer', seq: 3, upto: 6, last: false, text: 'Blue.' },
      { id: 'm-8', kind: 'user', seq: 8, unanswered: true, last: true, text: 'Unanswered' },
    ]);
    expect(barSig(got[1])).toBe('answer:0/3');
    expect(before(messages, 3).map((m) => m.id)).toEqual(['m-0', 'm-1']);
  });

  it('keeps your newest turn’s actions shown when another agent’s message comes after it', () => {
    const items: ChatItem[] = [
      ...SAVED,
      { type: 'user', text: 'From the lead', from: 'Lead' },
      { type: 'assistant', text: 'Done.' },
    ];
    const shown = [...messageBars(toUIMessages(items), []).values()].filter((b) => b.last);
    expect(shown.map((b) => [b.kind, b.seq])).toEqual([
      ['user', 3],
      ['answer', 3],
    ]);
  });

  it('a message asked again right after Clear memory shows that the memory starts over there', () => {
    const items: ChatItem[] = [
      { type: 'user', text: 'Name a color' },
      { type: 'assistant', text: 'Red.' },
      { type: 'user', text: 'Another one', fresh: true },
      { type: 'assistant', text: 'Blue.' },
    ];
    const messages = toUIMessages(items);
    expect(messages.map((m) => m.id)).toEqual(['m-0', 'm-1', 'm-2-fresh', 'm-2', 'm-3']);
    expect(messages[2].parts[0]).toMatchObject({ type: 'data-meta', data: { reset: true } });
    // (the answer before ends with the note, as it does with Clear memory; a fork from there leaves the message out)
    const bars = messageBars(messages, []);
    expect([...bars.keys()]).toEqual(['m-0', 'm-2-fresh', 'm-2', 'm-3']);
    expect(bars.get('m-2-fresh')).toMatchObject({ kind: 'answer', seq: 0, upto: 2, text: 'Red.' });
  });
});

describe('changing and asking again in an agent chat', () => {
  it('Edit opens your message in a box; Enter sends it in its place after the messages before it', async () => {
    const el = await open();
    expect(bars(el)).toHaveLength(4);
    // the newest turn's actions always show; the others when you point at them
    expect(bars(el).map((b) => b.classList.contains('opacity-0'))).toEqual([true, true, false, false]);
    await press(bars(el)[2].querySelector('[aria-label="Edit"]'));
    const box = el.querySelector<HTMLTextAreaElement>('.msg-editing textarea')!;
    expect(box.value).toBe('Another one');
    // Escape puts it back as it was
    await act(async () => box.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })));
    expect(el.querySelector('.msg-editing')).toBeNull();
    await press(bars(el)[2].querySelector('[aria-label="Edit"]'));
    const again = el.querySelector<HTMLTextAreaElement>('.msg-editing textarea')!;
    await act(async () => {
      const set = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!;
      set.call(again, 'Name a fruit');
      again.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => again.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })));
    await settle();
    expect(sent()).toEqual([{ text: 'Name a fruit', attachments: [], edit: 3 }]);
    // what came after it is gone from the page while the new answer comes
    expect(el.textContent).toContain('Name a fruit');
    expect(el.textContent).not.toContain('Blue.');
    expect(el.textContent).toContain('Red.');
    // the run ends: the saved chat, with its versions, comes back
    chat.items = [...SAVED.slice(0, 3), { type: 'user', text: 'Name a fruit' }, { type: 'assistant', text: 'Pear.' }];
    chat.versions = [{ at: 3, kind: 'edit', count: 2, current: 1 }];
    await act(async () => {
      sendStream!.push({ type: 'finish' });
      sendStream!.end();
    });
    await settle();
    await settle();
    expect(el.textContent).toContain('Pear.');
    const arrows = el.querySelector('.msg-versions')!;
    expect(arrows.textContent).toBe('2/2');
    expect(arrows.querySelector<HTMLButtonElement>('[aria-label="Next version"]')!.disabled).toBe(true);
    // the version before: asked for, and the chat loaded again
    const loads = requests.filter((r) => r.method === 'GET' && r.url === '/api/agents/a1/chats/c1').length;
    await press(arrows.querySelector('[aria-label="Previous version"]'));
    await settle();
    expect(requests.find((r) => r.url.endsWith('/versions'))).toMatchObject({
      method: 'PUT',
      body: { at: 3, kind: 'edit', version: 0 },
    });
    expect(requests.filter((r) => r.method === 'GET' && r.url === '/api/agents/a1/chats/c1').length).toBeGreaterThan(
      loads,
    );
  });

  it('the arrows wait for one switch to finish before the next (a double click goes one version on)', async () => {
    chat.versions = [{ at: 3, kind: 'edit', count: 3, current: 0 }];
    const el = await open();
    let done = () => {};
    switchingFor = new Promise<void>((r) => (done = r));
    const next = () => el.querySelector<HTMLButtonElement>('.msg-versions [aria-label="Next version"]')!;
    await press(next());
    expect(next().disabled).toBe(true);
    await press(next());
    await act(async () => done());
    await settle();
    expect(requests.filter((r) => r.url.endsWith('/versions')).map((r) => r.body.version)).toEqual([1]);
    expect(next().disabled).toBe(false);
  });

  it('Regenerate sends your message again for a new answer', async () => {
    const el = await open();
    await press(bars(el)[3].querySelector('[aria-label="Regenerate"]'));
    await settle();
    expect(sent()).toEqual([{ text: 'Another one', attachments: [], regenerate: 3 }]);
    expect(el.textContent).toContain('Another one');
    expect(el.textContent).not.toContain('Blue.');
  });

  it('Fork from here makes a chat with everything up to that answer, and the page opens it', async () => {
    const forked: Chat[] = [];
    const el = await open((c) => forked.push(c));
    await press(bars(el)[1].querySelector('[aria-label="Fork from here"]'));
    await settle();
    expect(requests.find((r) => r.url.endsWith('/fork'))).toMatchObject({ method: 'POST', body: { upto: 3 } });
    expect(forked.map((c) => c.id)).toEqual(['c2']);
  });

  it('while the agent works, a change waits: it says so and sends nothing', async () => {
    state.data = { runs: [{ chatId: 'c1', agentId: 'a1' }], approvals: [], agents: [] } as unknown as AppState;
    const el = await open();
    await press(bars(el)[3].querySelector('[aria-label="Regenerate"]'));
    await press(bars(el)[2].querySelector('[aria-label="Edit"]'));
    await settle();
    expect(sent()).toEqual([]);
    expect(el.querySelector('.msg-editing')).toBeNull();
    expect(document.getElementById('toasts')!.textContent).toContain('Painter is working.');
  });
});
