// Settings › Gateways (React): the list with each bot's state, letting in someone it ignored, adding a bot (its
// token sent on its own, then turned on), and a failed message's Retry. Plus the sidebar's lines.
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { connectEvents, state } from '../../web/core.ts';
import * as settings from '../../web/views/setup.tsx';
import { gatewayStatusLinks } from '../../web/gateway-status.ts';
import type { AppState, GatewayChatListing, GatewayListing, GatewayMessage } from '../../shared/types.ts';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const settle = () => act(() => new Promise((r) => setTimeout(r, 30)));

const gateway = (over: Partial<GatewayListing> = {}): GatewayListing => ({
  id: 'g1',
  platform: 'telegram',
  name: 'Phone',
  projectId: 'p1',
  target: { kind: 'brain' },
  users: ['42'],
  channels: [],
  enabled: true,
  createdAt: 1,
  updatedAt: 1,
  projectName: 'Home',
  targetName: 'Brain',
  credentials: { botToken: true, appToken: false },
  health: { status: 'connected', bot: '@athena_bot' },
  refused: [{ kind: 'user', id: '7', name: 'Bob', at: Date.now() }],
  ...over,
});
const failed: GatewayMessage = {
  id: 'm1',
  instanceId: 'g1',
  chatKey: '42',
  chatTitle: 'Ann',
  sourceId: '10',
  sender: { id: '42', name: 'Ann' },
  text: 'Summarize my notes',
  files: [{ name: 'notes.txt', path: 'C:\\up\\notes.txt', size: 9 }],
  status: 'failed',
  error: 'Telegram: Too Many Requests',
  answer: 'Here is the summary',
  sentParts: 0,
  createdAt: Date.now(),
  updatedAt: Date.now(),
};

const chatList: GatewayChatListing[] = [
  {
    key: '42',
    title: 'Ann',
    lastAt: Date.now(),
    conversation: {
      id: 'cmabc12345def678',
      title: 'Plan the launch',
      where: 'Athena',
      updatedAt: Date.now(),
      count: 2,
      open: { agentId: 'a1', chatId: 'cmabc12345def678' },
    },
  },
];

let requests: { method: string; url: string; body: unknown }[];
let list: GatewayListing[];
let chatsNow: GatewayChatListing[];
let el: HTMLElement;
// the server's events, sent by the test
let socket: { onmessage?: (m: { data: string }) => void } = {};
const serverEvent = (ev: object) => act(async () => socket.onmessage?.({ data: JSON.stringify({ ts: 0, ...ev }) }));
beforeEach(() => {
  vi.stubGlobal(
    'WebSocket',
    class {
      constructor() {
        socket = this as typeof socket;
      }
    },
  );
  connectEvents();
  document.body.innerHTML = '<div id="modal-root"></div><div id="toasts"></div><section id="view"></section>';
  el = document.getElementById('view')!;
  state.data = {
    settings: { look: {} },
    project: { id: 'p1', name: 'Home' },
    projects: [{ id: 'p1', name: 'Home' }],
  } as unknown as AppState;
  requests = [];
  list = [gateway()];
  chatsNow = chatList;
  vi.stubGlobal('fetch', async (url: string, init: RequestInit = {}) => {
    const method = init.method || 'GET';
    requests.push({ method, url, body: init.body ? JSON.parse(String(init.body)) : null });
    const json = (v: unknown) => new Response(JSON.stringify(v));
    if (url === '/api/gateways' && method === 'GET') return json(list);
    if (url.startsWith('/api/gateways/targets'))
      return json({ agents: [{ id: 'a1', name: 'Writer' }], teams: [{ id: 't1', name: 'Crew' }] });
    if (url === '/api/gateways' && method === 'POST')
      return json({ ...gateway({ id: 'g2', enabled: false }), ...(JSON.parse(String(init.body)) as object) });
    if (url.endsWith('/enabled')) return json(gateway({ id: 'g2' }));
    if (url === '/api/gateways/g1/messages') return json([failed]);
    if (url === '/api/gateways/g1/chats') return json(chatsNow);
    if (url === '/api/gateways/g1/chats/42')
      return json({
        title: 'Plan the launch',
        messages: [
          { from: 'Telegram: Ann (42)', text: 'Plan it', ts: Date.now(), you: true },
          { from: 'Writer', text: 'Here is the plan', ts: Date.now(), you: false },
        ],
      });
    return json({ ok: true });
  });
});
afterEach(() => {
  act(() => settings.unmount());
  vi.unstubAllGlobals();
});
const open = async (hash = '#/settings?tab=gateways') => {
  location.hash = hash;
  await act(async () => settings.render(el));
  await settle();
};
const button = (text: string) =>
  [...el.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent?.trim() === text)!;
const type = (input: HTMLInputElement, text: string) =>
  act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, text);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });

describe('Settings › Gateways', () => {
  it('lists each bot with how it is doing, and lets in someone it ignored', async () => {
    await open();
    const row = el.querySelector('[data-gateway="g1"]')!;
    expect(row.textContent).toContain('Telegram · Home · answered by Brain');
    expect(row.textContent).toContain('Connected as @athena_bot');
    expect(row.textContent).toContain('Ignored Bob (user 7)');
    expect(row.querySelector('.gateway-logo svg')?.getAttribute('aria-label')).toBe('Telegram');
    expect(button('Slack').querySelector('.gateway-logo svg')?.getAttribute('aria-label')).toBe('Slack');
    await act(async () => button('Let them in').click());
    expect(requests.find((r) => r.url === '/api/gateways/g1/allow')?.body).toEqual({ kind: 'user', value: '7' });
  });

  it('adds a bot: saves it, sends the token on its own, and turns it on', async () => {
    list = [];
    await open();
    await act(async () => button('Telegram').click());
    await settle();
    expect(el.textContent).toContain('New Telegram gateway');
    expect(el.textContent).toContain('@BotFather');
    await type(el.querySelector<HTMLInputElement>('input[type="password"]')!, 'SECRET-TOKEN');
    await act(async () => button('Add and turn on').click());
    await settle();
    const save = requests.find((r) => r.url === '/api/gateways' && r.method === 'POST')!;
    expect(save.body).toMatchObject({ platform: 'telegram', projectId: 'p1', target: { kind: 'brain' }, users: [] });
    expect(JSON.stringify(save.body)).not.toContain('SECRET-TOKEN');
    expect(requests.find((r) => r.url === '/api/gateways/g2/tokens')?.body).toEqual({ botToken: 'SECRET-TOKEN' });
    expect(requests.find((r) => r.url === '/api/gateways/g2/enabled')?.body).toEqual({ enabled: true });
  });

  it('keeps someone let in while the form is open, with what you changed there', async () => {
    list = [gateway({ users: ['1', '2'] })];
    await open('#/settings?tab=gateways&instance=g1');
    const users = () =>
      [...el.querySelectorAll<HTMLInputElement>('input.code')].find(
        (i) => i.value.includes('2') || i.value.includes('3'),
      )!;
    await type(users(), '2, 3');
    list = [gateway({ users: ['1', '2', '7'] })];
    await serverEvent({ type: 'gateways', id: 'g1' });
    await settle();
    expect(users().value).toBe('2, 7, 3');
    await act(async () => button('Save').click());
    await settle();
    expect(requests.find((r) => r.url === '/api/gateways' && r.method === 'POST')?.body).toMatchObject({
      id: 'g1',
      users: ['2', '7', '3'],
    });
  });

  it('asks before something else takes the place of its form', async () => {
    await open('#/settings?tab=gateways&instance=g1');
    const name = () => [...el.querySelectorAll('input')].find((i) => i.value.startsWith('Phone'))!;
    await act(async () => button('Messages').click());
    await settle();
    // (nothing was changed)
    expect(document.querySelector('.modal')).toBeNull();
    await act(async () => button('Edit').click());
    await settle();
    await type(name(), 'Phone 2');
    await act(async () => button('Messages').click());
    await settle();
    await act(async () =>
      [...document.querySelectorAll<HTMLButtonElement>('.modal button')]
        .find((b) => b.textContent === 'Cancel')!
        .click(),
    );
    await settle();
    expect(name().value).toBe('Phone 2');
  });

  it("shows a bot's messages from its link, and retries a failed one", async () => {
    await open('#/settings?tab=gateways&messages=g1');
    expect(el.textContent).toContain('Messages · Phone');
    expect(el.textContent).toContain('Summarize my notes');
    expect(el.textContent).toContain('Telegram: Too Many Requests');
    expect(el.textContent).toContain('notes.txt');
    await act(async () => button('Retry').click());
    expect(requests.some((r) => r.url === '/api/gateways/g1/messages/m1/retry' && r.method === 'POST')).toBe(true);
  });
});

describe('Settings › Gateways › Chats', () => {
  it('shows each chat, where it talks now with the id /resume takes, and what was said there', async () => {
    const copied: string[] = [];
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText: async (t: string) => void copied.push(t) },
    });
    await open('#/settings?tab=gateways&chats=g1');
    const row = el.querySelector('.gateway-chat')!;
    expect(row.textContent).toContain('Ann');
    expect(row.textContent).toContain('Talks in “Plan the launch” · Athena · 2 messages');
    expect(row.textContent).toContain('45def678');
    expect(row.querySelector('a')?.getAttribute('href')).toBe('#/agents/a1/cmabc12345def678');
    await act(async () => button('Copy ID').click());
    expect(copied).toEqual(['cmabc12345def678']);
    await act(async () => button('Show the conversation').click());
    await settle();
    const said = el.querySelector('.gateway-transcript')!.textContent;
    expect(said).toContain('Plan it');
    expect(said).toContain('Here is the plan');
  });

  it("writes Slack's !new, and one message as one", async () => {
    list = [gateway({ platform: 'slack' })];
    chatsNow = [
      { key: 'C1:1', title: '#general', lastAt: Date.now(), conversation: null },
      { ...chatList[0], key: 'D1', conversation: { ...chatList[0].conversation!, count: 1 } },
    ];
    await open('#/settings?tab=gateways&chats=g1');
    const [gone, one] = [...el.querySelectorAll('.gateway-chat')].map((r) => r.textContent);
    expect(gone).toContain('Talks in a conversation that is gone: !new in the chat starts afresh.');
    expect(one).toContain('· 1 message');
    expect(one).not.toContain('1 messages');
  });

  it('turns on sending what needs you, with a home chat', async () => {
    await open('#/settings?tab=gateways&instance=g1');
    const needs = [...el.querySelectorAll<HTMLElement>('.switch-row')].find((r) =>
      r.textContent?.includes('Send what needs you'),
    )!;
    expect(el.textContent).toContain('(/allow, /deny, /answer)');
    await act(async () => needs.querySelector<HTMLElement>('.toggle-text')!.click());
    await settle();
    expect(el.textContent).toContain('Home chat');
    await act(async () => el.querySelector<HTMLElement>('[aria-label="Home chat"]')!.click());
    await settle();
    await act(async () =>
      [...document.querySelectorAll<HTMLElement>('[role="option"]')]
        .find((option) => option.textContent?.trim() === 'Ann')!
        .click(),
    );
    await settle();
    await act(async () => button('Save').click());
    await settle();
    const save = requests.find((r) => r.url === '/api/gateways' && r.method === 'POST')!;
    expect(save.body).toMatchObject({ id: 'g1', needsYou: true, homeChat: '42' });
  });

  it('writes the commands for what needs you with ! for Slack', async () => {
    list = [gateway({ platform: 'slack' })];
    await open('#/settings?tab=gateways&instance=g1');
    expect(el.textContent).toContain('(!allow, !deny, !answer)');
    expect(el.textContent).not.toContain('/allow');
  });
});

describe('the sidebar lines', () => {
  it('puts the ones needing you first and links to what to look at', () => {
    const lines = gatewayStatusLinks([
      { id: 'a', name: 'Alpha', platform: 'slack', projectName: 'P', status: 'connected', failed: 0 },
      { id: 'b', name: 'Beta', platform: 'telegram', projectName: 'P', status: 'connected', failed: 2 },
      { id: 'c', name: 'Gamma', platform: 'discord', projectName: 'P', status: 'error', failed: 0 },
    ]);
    expect(lines.map((l) => [l.label, l.value, l.dot])).toEqual([
      ['Beta', '2 failed', 'warn'],
      ['Gamma', 'not connected', 'warn'],
      ['Alpha', 'connected', 'on'],
    ]);
    expect(lines[0].href).toBe('#/settings?tab=gateways&messages=b');
    expect(lines[2].href).toBe('#/settings?tab=gateways&instance=a');
  });
});
