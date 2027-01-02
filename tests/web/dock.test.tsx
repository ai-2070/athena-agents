// The Brain chat (React): opening from the button, who a message goes to, and /queue while it works.
import { act } from 'react';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { connectEvents, state } from '../../web/core.ts';
import { askBrain, initDock, openDock, savedAnswer } from '../../web/dock.tsx';
import type { AppState } from '../../shared/types.ts';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const settle = () => act(() => new Promise((r) => setTimeout(r, 40)));
// the server's events, sent by the test
class FakeSocket {
  static last: FakeSocket | null = null;
  onmessage: ((m: { data: string }) => void) | null = null;
  onclose: (() => void) | null = null;
  onopen: (() => void) | null = null;
  constructor() {
    FakeSocket.last = this;
  }
}
const serverEvent = (ev: object) =>
  act(async () => FakeSocket.last!.onmessage!({ data: JSON.stringify({ ts: 0, ...ev }) }));

// a Brain answer that stays on its way until the test ends it (or the page stops reading it)
let answering: ReadableStreamDefaultController<Uint8Array> | null = null;
let runs: object[] = [];
const calls: { url: string; body: Record<string, unknown> }[] = [];
beforeAll(() => {
  document.body.append(Object.assign(document.createElement('div'), { id: 'toasts' }));
  // (no animations in happy-dom)
  Element.prototype.animate ??= () =>
    ({ finished: Promise.resolve(), cancel() {}, onfinish: null, effect: null }) as unknown as Animation;
  Element.prototype.getAnimations ??= () => [];
  state.data = {
    runs: [],
    approvals: [],
    agents: [{ id: 'a1', name: 'Scout', emoji: '🔭', engine: 'eve', model: 'm', provider: 'custom' }],
    project: { id: 'p1', name: 'P' },
    settings: { brain: { provider: 'claude', model: 'haiku' } },
  } as unknown as AppState;
  vi.stubGlobal('fetch', async (url: string, init: RequestInit = {}) => {
    calls.push({ url, body: init.body ? JSON.parse(String(init.body)) : {} });
    const json = (v: unknown) => new Response(JSON.stringify(v), { headers: { 'content-type': 'application/json' } });
    if (url === '/api/brain/stream')
      return new Response(
        new ReadableStream<Uint8Array>({
          start: (c) => {
            answering = c;
            init.signal?.addEventListener('abort', () =>
              c.error(new DOMException('The operation was aborted.', 'AbortError')),
            );
          },
        }),
        { headers: { 'content-type': 'text/event-stream', 'x-vercel-ai-ui-message-stream': 'v1' } },
      );
    if (url === '/api/brain/history') return json([]);
    if (url === '/api/runs') return json(runs);
    if (url === '/api/state') return json(state.data);
    if (url === '/api/workflows') return json([{ id: 't1', name: 'Thumbs', members: ['a1'], lead: 'a1', steps: [] }]);
    if (url === '/api/task-board-people/p1')
      return json({ agents: [{ id: 'a1', name: 'Scout', emoji: '🔭' }], teams: [{ id: 't1', name: 'Thumbs' }] });
    return json({});
  });
  vi.stubGlobal('WebSocket', FakeSocket);
  connectEvents();
  initDock();
});
afterAll(() => vi.unstubAllGlobals());

const panel = () => document.querySelector<HTMLElement>('.dock')!;
const launcher = () => document.querySelector<HTMLButtonElement>('.bottom-bar .dock-launcher')!;
const input = () => document.querySelector<HTMLTextAreaElement>('textarea.dock-input')!;
// the box you type in: the pill editor that takes the textarea's place (it shows @mentions as pills)
const typing = () => document.querySelector<HTMLElement>('.dock-input[contenteditable="true"]')!;
const enter = () =>
  act(async () => void input().dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })));

describe('the Brain chat', () => {
  it('opens from its button in the bottom bar, and Ctrl+K closes it', async () => {
    await settle();
    expect(panel().classList.contains('hidden')).toBe(true);
    await act(async () => launcher().click());
    expect(panel().classList.contains('hidden')).toBe(false);
    expect(launcher().classList.contains('hidden')).toBe(true);
    await act(
      async () => void document.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', ctrlKey: true, bubbles: true })),
    );
    await settle();
    expect(launcher().classList.contains('hidden')).toBe(false);
    expect(panel().classList.contains('hidden')).toBe(true);
  });

  it('offers a few things to ask while the chat is empty, and one goes into the box when clicked', async () => {
    await act(async () => launcher().click());
    await settle();
    const offered = [...panel().querySelectorAll<HTMLButtonElement>('.dock-suggest')];
    expect(offered.map((b) => b.textContent)).toEqual([
      'What is everyone working on?',
      'Make me a social media team',
      'Write PROJECT.md for this project',
    ]);
    await act(async () => offered[1].click());
    expect(input().value).toBe('Make me a social media team');
    expect(document.activeElement).toBe(typing());
    // (leave the box as it was)
    input().value = '';
    await act(async () => void input().dispatchEvent(new Event('input', { bubbles: true })));
    await act(
      async () => void document.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', ctrlKey: true, bubbles: true })),
    );
    await settle();
  });

  it("offers the project's agents and teams for @, picks one with Enter rather than sending, and shows it as a pill", async () => {
    await act(async () => launcher().click());
    await settle();
    const sent = calls.filter((c) => c.url === '/api/brain/stream').length;
    input().value = 'Ask @Sc';
    await act(async () => void input().dispatchEvent(new Event('input', { bubbles: true })));
    await settle();
    expect(document.body.textContent).toContain('Scout');
    await enter();
    await settle();
    expect(input().value).toBe('Ask @Scout ');
    expect(calls.filter((c) => c.url === '/api/brain/stream')).toHaveLength(sent);
    expect(typing().querySelector('[data-mention="@Scout"]')).not.toBeNull();
    // (leave the box as it was)
    input().value = '';
    await act(async () => void input().dispatchEvent(new Event('input', { bubbles: true })));
    await act(
      async () => void document.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', ctrlKey: true, bubbles: true })),
    );
    await settle();
  });

  it('Ctrl+F (⌘F) opens a search box in the chat, and Esc closes only the box', async () => {
    await act(async () => launcher().click());
    await settle();
    input().focus();
    await act(
      async () =>
        void input().dispatchEvent(
          new KeyboardEvent('keydown', { key: 'f', metaKey: true, bubbles: true, cancelable: true }),
        ),
    );
    await settle();
    const found = panel().querySelector<HTMLInputElement>('[role="search"] input');
    expect(found).not.toBeNull();
    await act(
      async () =>
        void found!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })),
    );
    await settle();
    expect(panel().querySelector('[role="search"]')).toBeNull();
    expect(panel().classList.contains('hidden')).toBe(false);
    await act(
      async () => void document.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', ctrlKey: true, bubbles: true })),
    );
    await settle();
  });

  it('sends to the Brain, an agent or a team, and shows whose model answers', async () => {
    await act(async () => launcher().click());
    await settle();
    // the "To" button opens a menu with one choice checked
    const trigger = () => document.querySelector<HTMLButtonElement>('button.dock-target')!;
    const choices = () => [...document.querySelectorAll<HTMLElement>('[role="menuitemradio"]')];
    const open = async () => {
      await act(async () => trigger().click());
      await settle();
    };
    const pick = async (label: string) => {
      await open();
      await act(async () =>
        choices()
          .find((c) => c.textContent!.trim().endsWith(label))!
          .click(),
      );
      await settle();
    };
    await open();
    // (an agent's row starts with its badge)
    expect(choices().map((c) => c.textContent!.trim())).toEqual([
      'The Brain',
      'New agent from this',
      'New team from this',
      '🔭Scout',
      'Thumbs',
    ]);
    expect(choices().map((c) => c.getAttribute('aria-checked'))).toEqual(['true', 'false', 'false', 'false', 'false']);
    await act(async () => choices()[0].click());
    await settle();
    expect(document.querySelector('.st-menu')).toBeNull();
    await pick('Scout');
    expect(trigger().textContent).toContain('Scout');
    expect(document.querySelector('.dock-model .model-chip')).not.toBeNull();
    await pick('Thumbs');
    expect(trigger().textContent).toContain('Thumbs');
    expect(document.querySelector('.dock-model')!.textContent).toContain('★');
    await pick('The Brain');
    expect(trigger().textContent).toContain('The Brain');
  });

  it('Esc closes a menu that is open and leaves the chat open', async () => {
    await act(async () => launcher().click());
    await settle();
    await act(async () => document.querySelector<HTMLButtonElement>('button.dock-target')!.click());
    await settle();
    const popup = document.querySelector('.st-menu')!;
    expect(popup).not.toBeNull();
    await act(
      async () =>
        void popup.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })),
    );
    await settle();
    expect(document.querySelector('.st-menu')).toBeNull();
    expect(panel().classList.contains('hidden')).toBe(false);
  });

  it('/queue waits while the Brain is answering, and × takes it back', async () => {
    input().value = 'plan the week';
    await enter();
    for (let i = 0; i < 50 && !answering; i++) await settle();
    expect(document.querySelector('.dock-list')!.textContent).toContain('The Brain is looking at the project…');
    expect(input().placeholder).toContain('/queue');
    input().value = '/queue then the newsletter';
    await enter();
    await settle();
    const waiting = document.querySelector('.dock-held .queued-list')!;
    expect(waiting.querySelector('.queued-head')!.textContent).toBe('Sends when everything above is done');
    expect(waiting.querySelector('.queued-text')!.textContent).toBe('then the newsletter');
    await act(async () => waiting.querySelector<HTMLButtonElement>('button[aria-label="Don\'t send this"]')!.click());
    await settle();
    expect(document.querySelector('.dock-held .queued-list')).toBeNull();
    // (the message you sent first stays at the top)
    expect(document.querySelector('.dock-msg.user')!.textContent).toBe('plan the week');
  });

  it('while the Brain answers, an empty box shows Stop; a message sent then cuts the answer off and is answered now', async () => {
    // (the answer to "plan the week" is still on its way)
    const button = (label: string) => document.querySelector(`.dock button[aria-label="${label}"]`);
    expect(button('Stop')).not.toBeNull();
    expect(button('Send')).toBeNull();
    input().value = 'actually, just Monday';
    await act(async () => void input().dispatchEvent(new Event('input', { bubbles: true })));
    await settle();
    expect(button('Stop')).toBeNull();
    expect(button('Send')).not.toBeNull();
    await enter();
    const asked = () => calls.filter((c) => c.url === '/api/brain/stream');
    for (let i = 0; i < 50 && asked().length < 2; i++) await settle();
    // the server cuts off the answer it is writing (and keeps its question); the new message is asked now
    expect(calls.find((c) => c.url === '/api/brain/steer')!.body).toEqual({});
    expect(asked().map((c) => c.body.text)).toEqual(['plan the week', 'actually, just Monday']);
    expect(document.querySelector('.dock-list')!.textContent).toContain(
      "Stopped the Brain's answer to take your new message.",
    );
    expect(button('Stop')).not.toBeNull();
  });

  it('an answer cut off too late to stop still shows, with what it did', async () => {
    const before = document.querySelectorAll('.dock-msg').length;
    await serverEvent({
      type: 'brain-late',
      projectId: 'p1',
      goal: false,
      answer: {
        answer: 'Made the launch team.',
        done: [{ kind: 'team', text: 'Created the team "Launch"' }],
        delegate: null,
        model: { provider: 'claude', model: 'haiku' },
        project: 'P',
      },
    });
    await settle();
    expect(document.querySelector('.dock-list')!.textContent).toContain('Made the launch team.');
    expect(document.querySelectorAll('.dock-msg').length).toBeGreaterThan(before);
    // (another project's: not here)
    await serverEvent({
      type: 'brain-late',
      projectId: 'p2',
      goal: false,
      answer: {
        answer: 'Not for this project.',
        done: [],
        delegate: null,
        model: { provider: 'claude', model: 'haiku' },
        project: 'Q',
      },
    });
    await settle();
    expect(document.querySelector('.dock-list')!.textContent).not.toContain('Not for this project.');
  });

  it('queued messages in the Brain chat: Up changes the last one, Alt+Up moves one up', async () => {
    // (the Brain is still answering, so these wait)
    for (const t of ['/queue first', '/queue second']) {
      input().value = t;
      await enter();
    }
    await settle();
    const texts = () => [...document.querySelectorAll('.dock-held .queued-text')].map((n) => n.textContent);
    expect(texts()).toEqual(['first', 'second']);
    input().value = '';
    await act(async () => void input().dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true })));
    await settle();
    const edit = document.querySelector<HTMLTextAreaElement>('.dock-held .queued-edit')!;
    expect(edit.value).toBe('second');
    edit.value = 'second, changed';
    await act(async () => void edit.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })));
    await settle();
    expect(texts()).toEqual(['first', 'second, changed']);
    expect(document.activeElement).toBe(typing());
    const last = document.querySelectorAll<HTMLButtonElement>('.dock-held .queued-text')[1];
    await act(
      async () =>
        void last.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', altKey: true, bubbles: true })),
    );
    await settle();
    expect(texts()).toEqual(['second, changed', 'first']);
  });

  it('a card left "Working…" by a dropped connection ends once it is back, so /queue goes on', async () => {
    runs = [{ id: 'r1', agentId: 'a1', chatId: 'late-1' }];
    await serverEvent({
      type: 'brain-late',
      projectId: 'p1',
      answer: {
        answer: 'Scout is on it.',
        done: [],
        delegate: { kind: 'agent', id: 'a1', name: 'Scout', sent: { chatId: 'late-1' } },
      },
    });
    await settle();
    expect(panel().textContent).toContain('Working…');
    // (the run ended while nothing was connected)
    runs = [];
    await act(async () => FakeSocket.last!.onopen!());
    await act(async () => FakeSocket.last!.onopen!());
    await settle();
    await settle();
    expect(panel().textContent).not.toContain('Working…');
  });

  it('asking the Brain from elsewhere leaves what you were writing in the box', async () => {
    const write = (text: string) =>
      act(async () => {
        input().value = text;
        input().dispatchEvent(new Event('input', { bubbles: true }));
      });
    await write('half a thought');
    await act(async () => openDock('auto', 'Make me a team for '));
    expect(input().value).toBe('half a thought\nMake me a team for ');
    await write('half a thought');
    calls.length = 0;
    await act(async () => void askBrain('Look at the new project.', ['C:/up/a.txt']));
    await settle();
    expect(calls.find((c) => c.url === '/api/brain/stream')?.body).toMatchObject({ text: 'Look at the new project.' });
    expect(input().value).toBe('half a thought');
    await write('');
    await act(async () => openDock('auto', 'Make me a team for '));
    expect(input().value).toBe('Make me a team for ');
    await write('');
    await act(async () => answering?.close());
    await settle();
  });
});

describe('a reopened Brain chat', () => {
  it('shows what the Brain did as actions, not as lines of its answer', () => {
    const done = [{ kind: 'skill' as const, text: 'Made the skill "Finish the job"', skillId: 'finish-the-job' }];
    expect(savedAnswer({ role: 'brain', text: 'I made it.', ts: 1, done })).toEqual({
      answer: 'I made it.',
      done,
      delegate: undefined,
    });
    const steps = [
      { id: 't1', name: 'Read', input: { file_path: 'README.md' }, state: 'done' as const, output: 'hello' },
    ];
    expect(savedAnswer({ role: 'brain', text: 'It says hello.', ts: 2, steps })).toMatchObject({
      answer: 'It says hello.',
      done: [],
      steps,
    });
  });

  it('splits the "(…)" lines off answers saved before actions were kept apart', () => {
    const r = savedAnswer({
      role: 'brain',
      text: 'I made it.\n(Made the skill "Finish the job")\n(Updated "Code Review Team": access)\n(handed to Web Team: Build it.)',
      ts: 1,
    });
    expect(r.answer).toBe('I made it.');
    expect(r.done.map((d) => d.text)).toEqual([
      'Made the skill "Finish the job"',
      'Updated "Code Review Team": access',
    ]);
    expect(r.delegate?.name).toBe('Web Team');
    // a whole answer in brackets stays the answer
    expect(
      savedAnswer({ role: 'brain', text: '(stopped before answering: the user sent a new message)', ts: 1 }),
    ).toMatchObject({ answer: '(stopped before answering: the user sent a new message)', done: [] });
  });
});
