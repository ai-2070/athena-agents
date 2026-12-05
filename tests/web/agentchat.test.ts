// The floating window's agent tab: focus asked for before its chat has loaded is given once it has.
import { act } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { state } from '../../web/core.ts';
import { launchChanged, renderAgentChat } from '../../web/agentchat.tsx';
import type { AppState, TerminalLaunch } from '../../shared/types.ts';

// (xterm needs a real screen: a stand-in that says which terminal it shows)
vi.mock('../../web/terminalview.tsx', async () => {
  const { createElement } = await import('react');
  return { XTerm: ({ id }: { id: string }) => createElement('div', { className: 'xterm-stand-in' }, `terminal ${id}`) };
});

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const settle = () => act(() => new Promise((r) => setTimeout(r, 40)));

afterEach(() => {
  vi.unstubAllGlobals();
  document.body.innerHTML = '';
});

describe('renderAgentChat()', () => {
  it('focus asked for right away lands in the message box once the chat is there', async () => {
    state.data = {
      runs: [],
      approvals: [],
      agents: [{ id: 'a1', name: 'Scout', engine: 'eve', model: 'm', provider: 'custom' }],
      settings: {},
    } as unknown as AppState;
    vi.stubGlobal(
      'fetch',
      async (url: string) =>
        new Response(JSON.stringify(url === '/api/agents/a1/chats' ? [] : {}), {
          headers: { 'content-type': 'application/json' },
        }),
    );
    const el = document.createElement('div');
    document.body.append(el);
    const tab = renderAgentChat(el, 'a1');
    // (what chatwin.ts does a moment after opening a tab: the chat is still loading)
    tab.focus();
    // (the box you type in is the pill editor that takes the textarea's place)
    const box = () => el.querySelector('[role="textbox"][contenteditable="true"]');
    for (let i = 0; i < 100 && (!box() || document.activeElement !== box()); i++) await settle();
    expect(document.activeElement).toBe(box());
    tab.destroy();
  });
});

describe('the agent chat box', () => {
  it('shows an @mention of another agent as a pill, not the agent it talks to', async () => {
    state.data = {
      runs: [],
      approvals: [],
      agents: [
        { id: 'a1', name: 'Scout', engine: 'eve', model: 'm', provider: 'custom' },
        { id: 'a2', name: 'Writer', engine: 'eve', model: 'm', provider: 'custom' },
      ],
      settings: {},
    } as unknown as AppState;
    vi.stubGlobal(
      'fetch',
      async (url: string) =>
        new Response(JSON.stringify(url === '/api/agents/a1/chats' ? [] : {}), {
          headers: { 'content-type': 'application/json' },
        }),
    );
    const el = document.createElement('div');
    document.body.append(el);
    const tab = renderAgentChat(el, 'a1');
    for (let i = 0; i < 100 && !el.querySelector('[role="textbox"][contenteditable="true"]'); i++) await settle();
    const box = el.querySelector<HTMLTextAreaElement>('textarea')!;
    await act(async () => {
      box.value = 'Ask @Writer and @Scout';
      box.dispatchEvent(new Event('input', { bubbles: true }));
    });
    const editor = el.querySelector<HTMLElement>('[role="textbox"][contenteditable="true"]')!;
    expect([...editor.querySelectorAll('[data-mention]')].map((p) => p.getAttribute('data-mention'))).toEqual([
      '@Writer',
    ]);
    tab.destroy();
  });
});

describe("a chat of a project that isn't open (an Overview pane)", () => {
  it('finds its agent in that project, and its requests and files go there', async () => {
    state.data = {
      runs: [],
      approvals: [],
      agents: [{ id: 'a1', name: 'Scout', engine: 'eve', model: 'm', provider: 'custom' }],
      settings: {},
    } as unknown as AppState;
    const urls: string[] = [];
    vi.stubGlobal('fetch', async (url: string) => {
      urls.push(url);
      const body =
        url === '/api/p/p2/agents'
          ? [{ id: 'far', name: 'Far writer', engine: 'eve', model: 'm', provider: 'custom' }]
          : url.endsWith('/chats')
            ? []
            : {};
      return new Response(JSON.stringify(body), { headers: { 'content-type': 'application/json' } });
    });
    const el = document.createElement('div');
    document.body.append(el);
    const tab = renderAgentChat(el, 'far', { projectId: 'p2' });
    for (let i = 0; i < 100 && !el.querySelector('[role="textbox"][contenteditable="true"]'); i++) await settle();
    expect(el.querySelector('[role="textbox"][contenteditable="true"]')).not.toBeNull();
    expect(urls).toContain('/api/p/p2/agents');
    expect(urls).toContain('/api/p/p2/agents/far/chats');
    expect(urls).not.toContain('/api/agents/far/chats');
    for (let i = 0; i < 50 && !urls.includes('/api/p/p2/agents/far/commands'); i++) await settle();
    expect(urls).toContain('/api/p/p2/agents/far/commands');
    // its MEMORY.md is read from that project
    if (!document.getElementById('modal-root'))
      document.body.append(Object.assign(document.createElement('div'), { id: 'modal-root' }));
    await act(async () =>
      [...el.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent?.includes('MEMORY.md'))!.click(),
    );
    for (let i = 0; i < 20 && !urls.includes('/api/p/p2/memory/far'); i++) await settle();
    expect(urls).toContain('/api/p/p2/memory/far');
    expect(urls).not.toContain('/api/memory/far');
    document.querySelectorAll('.modal-back').forEach((m) => m.remove());
    // (no Full page link: that page is the open project's)
    expect(el.textContent).not.toContain('Full page');
    tab.destroy();
  });

  it("doesn't take its twin's run in the open project for its own (a copied project has the same ids)", async () => {
    const run = (projectId: string) => ({
      id: 'r1',
      agentId: 'far',
      chatId: 'c1',
      projectId,
      startedAt: 1,
      agentName: 'Far writer',
      parentRunId: null,
    });
    vi.stubGlobal('fetch', async (url: string) => {
      const body =
        url === '/api/p/p2/agents'
          ? [{ id: 'far', name: 'Far writer', engine: 'eve', model: 'm', provider: 'custom' }]
          : url.endsWith('/chats')
            ? [{ id: 'c1', title: 'Mine' }]
            : url.endsWith('/chats/c1')
              ? { id: 'c1', title: 'Mine', items: [] }
              : url.endsWith('/commands')
                ? []
                : {};
      return new Response(JSON.stringify(body), { headers: { 'content-type': 'application/json' } });
    });
    const working = async (projectId: string) => {
      state.data = {
        runs: [run(projectId)],
        approvals: [],
        agents: [],
        project: { id: 'p1' },
        settings: {},
      } as unknown as AppState;
      const el = document.createElement('div');
      document.body.append(el);
      const tab = renderAgentChat(el, 'far', { projectId: 'p2' });
      for (let i = 0; i < 100 && !el.querySelector('[role="textbox"][contenteditable="true"]'); i++) await settle();
      await settle();
      const stop = !!el.querySelector('button[aria-label="Stop"]');
      tab.destroy();
      el.remove();
      return stop;
    };
    expect(await working('p1')).toBe(false);
    expect(await working('p2')).toBe(true);
  });
});

describe('the agent tab', () => {
  it('New chat clicked before the latest chat was found stays on the new chat', async () => {
    state.data = {
      runs: [],
      approvals: [],
      agents: [{ id: 'a1', name: 'Scout', engine: 'eve', model: 'm', provider: 'custom' }],
      settings: {},
    } as unknown as AppState;
    let found!: () => void;
    const json = (v: unknown) => new Response(JSON.stringify(v), { headers: { 'content-type': 'application/json' } });
    vi.stubGlobal('fetch', async (url: string, init: RequestInit = {}) => {
      // (the list of chats is slow to come)
      if (url === '/api/agents/a1/chats' && init.method !== 'POST')
        return new Promise<Response>((r) => (found = () => r(json([{ id: 'c7', title: 'Mine' }]))));
      if (url === '/api/agents/a1/chats') return json({ id: 'c8', title: 'New chat', items: [] });
      if (/\/chats\/c\d$/.test(url)) return json({ id: url.split('/').pop(), title: 'Chat', items: [] });
      return json(url.endsWith('/commands') ? [] : {});
    });
    const el = document.createElement('div');
    document.body.append(el);
    const tab = renderAgentChat(el, 'a1');
    await settle();
    const full = () => el.querySelector<HTMLAnchorElement>('a[title="Open the full chat page"]')!.getAttribute('href');
    await act(async () =>
      [...el.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent?.includes('New chat'))!.click(),
    );
    await settle();
    expect(full()).toBe('#/agents/a1/c8');
    await act(async () => found());
    await settle();
    expect(full()).toBe('#/agents/a1/c8');
    act(() => tab.destroy());
  });

  it('opens its latest own chat (not a team session, nor a private one), and New chat starts a fresh one', async () => {
    state.data = {
      runs: [],
      approvals: [],
      agents: [{ id: 'a1', name: 'Scout', engine: 'eve', model: 'm', provider: 'custom' }],
      settings: {},
    } as unknown as AppState;
    const posts: string[] = [];
    vi.stubGlobal('fetch', async (url: string, init: RequestInit = {}) => {
      if (init.method === 'POST') posts.push(url);
      const body =
        url === '/api/agents/a1/chats' && init.method !== 'POST'
          ? [
              { id: 'team1', title: 'Team: Social', teamId: 't1' },
              // (a gateway's private conversation is newer, but never this tab's)
              { id: 'c9', title: 'Telegram', conversationId: 'gw-telegram-1' },
              { id: 'c7', title: 'Mine' },
            ]
          : url === '/api/agents/a1/chats'
            ? { id: 'c8', title: 'New chat', items: [] }
            : /\/chats\/c\d$/.test(url)
              ? { id: url.split('/').pop(), title: 'Chat', items: [] }
              : url.endsWith('/commands')
                ? []
                : {};
      return new Response(JSON.stringify(body), { headers: { 'content-type': 'application/json' } });
    });
    const el = document.createElement('div');
    document.body.append(el);
    const tab = renderAgentChat(el, 'a1');
    await settle();
    await settle();
    const full = () => el.querySelector<HTMLAnchorElement>('a[title="Open the full chat page"]')!.getAttribute('href');
    expect(full()).toBe('#/agents/a1/c7');
    await act(async () =>
      [...el.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent?.includes('New chat'))!.click(),
    );
    await settle();
    expect(posts).toEqual(['/api/agents/a1/chats']);
    expect(full()).toBe('#/agents/a1/c8');
    act(() => tab.destroy());
    expect(el.innerHTML).toBe('');
  });
});

describe("the agent tab's terminal", () => {
  const json = (v: unknown) => new Response(JSON.stringify(v), { headers: { 'content-type': 'application/json' } });
  let made: unknown[];
  let synced: string[];
  // (the agent's latest chat is c1: a Claude Code terminal carries on its conversation)
  const stub = ({ chats = [{ id: 'c1', title: 'Chat' }] }: { chats?: unknown[] } = {}) => {
    made = [];
    synced = [];
    vi.stubGlobal('fetch', async (url: string, init: RequestInit = {}) => {
      if (url === '/api/terminals' && init.method === 'POST') {
        made.push(JSON.parse(String(init.body)));
        return json({ id: 't-new', title: 'Coder' });
      }
      if (url.endsWith('/sync')) {
        synced.push(url);
        return json({ ok: true });
      }
      if (url === '/api/agents/a1/chats' && init.method === 'POST')
        return json({ id: 'c-made', title: 'New chat', items: [] });
      if (/\/chats\/c[\w-]+$/.test(url)) return json({ id: url.split('/').pop(), title: 'Chat', items: [] });
      return json(url.endsWith('/chats') ? chats : url.endsWith('/commands') ? [] : {});
    });
  };
  const button = (el: HTMLElement, text: string) =>
    [...el.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent === text);
  const shown = (el: HTMLElement) => el.querySelector('.xterm-stand-in')?.textContent || null;
  const data = (agentTui: boolean, terminals: unknown[] = []) =>
    ({
      runs: [],
      approvals: [],
      project: { id: 'p1' },
      agents: [
        { id: 'a1', name: 'Coder', engine: 'claude-code', model: 'sonnet' },
        { id: 'a2', name: 'Scout', engine: 'eve', model: 'm', provider: 'custom' },
      ],
      terminals,
      settings: { agentTui },
    }) as unknown as AppState;

  it('opens on the chat by default, and the button switches to a new terminal of the agent and back', async () => {
    state.data = data(false);
    stub();
    const el = document.createElement('div');
    document.body.append(el);
    const tab = renderAgentChat(el, 'a1');
    for (let i = 0; i < 100 && !el.querySelector('[role="textbox"][contenteditable="true"]'); i++) await settle();
    expect(shown(el)).toBeNull();
    await act(async () => button(el, 'Terminal')!.click());
    for (let i = 0; i < 50 && !shown(el); i++) await settle();
    expect(made).toEqual([{ kind: 'agent', agentId: 'a1', chatId: 'c1' }]);
    expect(shown(el)).toBe('terminal t-new');
    expect(button(el, 'New chat')).toBeUndefined();
    expect(el.querySelector('a[title="Open the terminal on the Terminals page"]')!.getAttribute('href')).toBe(
      '#/terminals/t-new',
    );
    await act(async () => button(el, 'Chat')!.click());
    expect(shown(el)).toBeNull();
    expect(button(el, 'New chat')).toBeDefined();
    // (the chat shows what was said in the terminal meanwhile)
    expect(synced).toEqual(['/api/terminals/t-new/sync']);
    act(() => tab.destroy());
  });

  it("a Claude Code agent's terminal is the chat's own: one open for another chat, or none, isn't picked up", async () => {
    state.data = data(true, [
      { id: 't-loose', agentId: 'a1', exited: false, projectId: 'p1' },
      { id: 't-c2', agentId: 'a1', chatId: 'c2', exited: false, projectId: 'p1' },
    ]);
    stub();
    const el = document.createElement('div');
    document.body.append(el);
    const tab = renderAgentChat(el, 'a1');
    for (let i = 0; i < 50 && !shown(el); i++) await settle();
    expect(made).toEqual([{ kind: 'agent', agentId: 'a1', chatId: 'c1' }]);
    expect(shown(el)).toBe('terminal t-new');
    act(() => tab.destroy());
  });

  it('a tab with no chat yet makes one for the terminal to carry on', async () => {
    state.data = data(true);
    stub({ chats: [] });
    const el = document.createElement('div');
    document.body.append(el);
    const tab = renderAgentChat(el, 'a1');
    for (let i = 0; i < 50 && !shown(el); i++) await settle();
    expect(made).toEqual([{ kind: 'agent', agentId: 'a1', chatId: 'c-made' }]);
    expect(shown(el)).toBe('terminal t-new');
    act(() => tab.destroy());
  });

  it("opening on the terminal doesn't load the chat until it is switched to, then keeps it", async () => {
    state.data = data(true, [{ id: 't-open', agentId: 'a1', chatId: 'c1', exited: false, projectId: 'p1' }]);
    stub();
    const urls: string[] = [];
    const stubbed = globalThis.fetch;
    vi.stubGlobal('fetch', (url: string, init?: RequestInit) => (urls.push(url), stubbed(url, init)));
    const el = document.createElement('div');
    document.body.append(el);
    const tab = renderAgentChat(el, 'a1');
    for (let i = 0; i < 50 && !shown(el); i++) await settle();
    await settle();
    const box = () => el.querySelector('[role="textbox"][contenteditable="true"]');
    expect(box()).toBeNull();
    expect(urls).not.toContain('/api/agents/a1/chats/c1');
    await act(async () => button(el, 'Chat')!.click());
    for (let i = 0; i < 100 && !box(); i++) await settle();
    expect(urls).toContain('/api/agents/a1/chats/c1');
    // (back on the terminal the chat stays, hidden)
    await act(async () => button(el, 'Terminal')!.click());
    for (let i = 0; i < 50 && !shown(el); i++) await settle();
    expect(box()).not.toBeNull();
    act(() => tab.destroy());
  });

  it('opens on the terminal when that is the default, picking up the one already open', async () => {
    state.data = data(true, [
      { id: 't-old', agentId: 'a1', chatId: 'c1', exited: true, projectId: 'p1' },
      { id: 't-other', agentId: 'a1', exited: false, projectId: 'p9' },
      { id: 't-open', agentId: 'a1', chatId: 'c1', exited: false, projectId: 'p1' },
    ]);
    stub();
    const el = document.createElement('div');
    document.body.append(el);
    const tab = renderAgentChat(el, 'a1');
    for (let i = 0; i < 50 && !shown(el); i++) await settle();
    expect(shown(el)).toBe('terminal t-open');
    expect(made).toEqual([]);
    act(() => tab.destroy());
  });

  it("offers a restart when the agent's model changed since its terminal started, in that terminal's place", async () => {
    state.data = data(true, [
      {
        id: 't-open',
        agentId: 'a1',
        chatId: 'c1',
        exited: false,
        projectId: 'p1',
        launch: { engine: 'claude-code', model: 'haiku', effort: '' },
        resumes: true,
      },
    ]);
    stub();
    const el = document.createElement('div');
    document.body.append(el);
    const tab = renderAgentChat(el, 'a1');
    for (let i = 0; i < 50 && !el.querySelector('.agent-tui-changed'); i++) await settle();
    // (the model can be switched from the terminal's own bar)
    expect(el.querySelector('.agent-tui-model button')).not.toBeNull();
    const bar = el.querySelector('.agent-tui-changed')!;
    expect(bar.textContent).toContain('the conversation carries on');
    await act(async () => button(el, 'Restart')!.click());
    for (let i = 0; i < 50 && shown(el) !== 'terminal t-new'; i++) await settle();
    expect(made).toEqual([{ kind: 'agent', agentId: 'a1', replaces: 't-open', chatId: 'c1' }]);
    expect(shown(el)).toBe('terminal t-new');
    act(() => tab.destroy());
  });

  it("doesn't promise the conversation carries on when Claude Code hasn't saved it yet", async () => {
    state.data = data(true, [
      {
        id: 't-open',
        agentId: 'a1',
        chatId: 'c1',
        exited: false,
        projectId: 'p1',
        launch: { engine: 'claude-code', model: 'haiku', effort: '' },
      },
    ]);
    stub();
    const el = document.createElement('div');
    document.body.append(el);
    const tab = renderAgentChat(el, 'a1');
    for (let i = 0; i < 50 && !el.querySelector('.agent-tui-changed'); i++) await settle();
    expect(el.querySelector('.agent-tui-changed')!.textContent).toContain('it starts a new conversation');
    act(() => tab.destroy());
  });

  it('says nothing when only the effort changed to one its engine sends the same', async () => {
    state.data = data(true, [
      {
        id: 't-open',
        agentId: 'a1',
        chatId: 'c1',
        exited: false,
        projectId: 'p1',
        // (Claude Code's least effort is low: minimal goes as low)
        launch: { engine: 'claude-code', model: 'sonnet', effort: 'minimal' },
      },
    ]);
    (state.data.agents[0] as { effort?: string }).effort = 'low';
    stub();
    const el = document.createElement('div');
    document.body.append(el);
    const tab = renderAgentChat(el, 'a1');
    for (let i = 0; i < 50 && !shown(el); i++) await settle();
    await settle();
    expect(el.querySelector('.agent-tui-changed')).toBeNull();
    act(() => tab.destroy());
  });

  it('Start again picks up the terminal another tab started in its place, rather than a second one', async () => {
    const live = { id: 't-open', agentId: 'a1', chatId: 'c1', exited: false, projectId: 'p1' };
    state.data = data(true, [live]);
    stub();
    const el = document.createElement('div');
    document.body.append(el);
    const tab = renderAgentChat(el, 'a1');
    for (let i = 0; i < 50 && !shown(el); i++) await settle();
    // (another tab restarted it: the old one is gone, its replacement is open)
    await act(async () => {
      state.data = data(true, [{ ...live, id: 't-2' }]);
      for (const f of state.listeners) f(state.data);
    });
    expect(el.textContent).toContain('The terminal has ended.');
    await act(async () => button(el, 'Start again')!.click());
    for (let i = 0; i < 50 && shown(el) !== 'terminal t-2'; i++) await settle();
    expect(shown(el)).toBe('terminal t-2');
    expect(made).toEqual([]);
    act(() => tab.destroy());
  });

  it('Start again on one that ended, with none open, starts a new one in its place', async () => {
    state.data = data(true, [{ id: 't-open', agentId: 'a1', chatId: 'c1', exited: false, projectId: 'p1' }]);
    stub();
    const el = document.createElement('div');
    document.body.append(el);
    const tab = renderAgentChat(el, 'a1');
    for (let i = 0; i < 50 && !shown(el); i++) await settle();
    await act(async () => {
      state.data = data(true, [{ id: 't-open', agentId: 'a1', chatId: 'c1', exited: true, projectId: 'p1' }]);
      for (const f of state.listeners) f(state.data);
    });
    await act(async () => button(el, 'Start again')!.click());
    for (let i = 0; i < 50 && shown(el) !== 'terminal t-new'; i++) await settle();
    // (the server closes the ended one, and a saved Claude Code conversation carries on)
    expect(made).toEqual([{ kind: 'agent', agentId: 'a1', replaces: 't-open', chatId: 'c1' }]);
    expect(shown(el)).toBe('terminal t-new');
    act(() => tab.destroy());
  });

  it("Restart isn't swallowed by another tab's start of the agent's terminal under way", async () => {
    // (the first tab starts a terminal, slowly)
    state.data = data(true);
    const posts: unknown[] = [];
    let release!: () => void;
    vi.stubGlobal('fetch', async (url: string, init: RequestInit = {}) => {
      if (url === '/api/terminals' && init.method === 'POST') {
        const body = JSON.parse(String(init.body)) as { replaces?: string };
        posts.push(body);
        if (!body.replaces) await new Promise<void>((r) => (release = r));
        return json({ id: body.replaces ? 't-restarted' : 't-slow', title: 'Coder' });
      }
      if (url.endsWith('/chats/c1')) return json({ id: 'c1', title: 'Chat', items: [] });
      return json(url.endsWith('/chats') ? [{ id: 'c1', title: 'Chat' }] : url.endsWith('/commands') ? [] : {});
    });
    const one = document.createElement('div');
    document.body.append(one);
    const first = renderAgentChat(one, 'a1');
    for (let i = 0; i < 50 && !posts.length; i++) await settle();
    // (the second tab shows a terminal that runs on an old model)
    state.data = data(true, [
      {
        id: 't-open',
        agentId: 'a1',
        chatId: 'c1',
        exited: false,
        projectId: 'p1',
        launch: { engine: 'claude-code', model: 'haiku', effort: '' },
      },
    ]);
    const two = document.createElement('div');
    document.body.append(two);
    const second = renderAgentChat(two, 'a1');
    for (let i = 0; i < 50 && !button(two, 'Restart'); i++) await settle();
    await act(async () => button(two, 'Restart')!.click());
    for (let i = 0; i < 50 && shown(two) !== 'terminal t-restarted'; i++) await settle();
    expect(posts).toEqual([
      { kind: 'agent', agentId: 'a1', chatId: 'c1' },
      { kind: 'agent', agentId: 'a1', replaces: 't-open', chatId: 'c1' },
    ]);
    expect(shown(two)).toBe('terminal t-restarted');
    await act(async () => release());
    act(() => {
      first.destroy();
      second.destroy();
    });
  });

  it('says nothing when the terminal runs on what the agent has now', async () => {
    state.data = data(true, [
      {
        id: 't-open',
        agentId: 'a1',
        chatId: 'c1',
        exited: false,
        projectId: 'p1',
        launch: { engine: 'claude-code', model: 'sonnet', effort: '' },
      },
    ]);
    stub();
    const el = document.createElement('div');
    document.body.append(el);
    const tab = renderAgentChat(el, 'a1');
    for (let i = 0; i < 50 && !shown(el); i++) await settle();
    await settle();
    expect(el.querySelector('.agent-tui-changed')).toBeNull();
    act(() => tab.destroy());
  });

  it('an API-model agent has no terminal: it opens on the chat and has no button', async () => {
    state.data = data(true);
    stub();
    const el = document.createElement('div');
    document.body.append(el);
    const tab = renderAgentChat(el, 'a2');
    for (let i = 0; i < 100 && !el.querySelector('[role="textbox"][contenteditable="true"]'); i++) await settle();
    expect(shown(el)).toBeNull();
    expect(button(el, 'Terminal')).toBeUndefined();
    expect(made).toEqual([]);
    act(() => tab.destroy());
  });
});

describe('launchChanged()', () => {
  const launch: TerminalLaunch = { engine: 'claude-code', model: 'sonnet', effort: 'high' };
  it('sees a change of engine, model or the effort the engine sends', () => {
    expect(launchChanged(launch, { engine: 'claude-code', model: 'sonnet', effort: 'high' })).toBe(false);
    expect(launchChanged(launch, { engine: 'claude-code', model: 'opus', effort: 'high' })).toBe(true);
    expect(launchChanged(launch, { engine: 'codex', model: 'sonnet', effort: 'high' })).toBe(true);
    expect(launchChanged(launch, { engine: 'claude-code', model: 'sonnet', effort: 'max' })).toBe(true);
    expect(launchChanged(undefined, { engine: 'claude-code', model: 'opus' })).toBe(false);
  });

  it('takes two efforts the engine sends as one as no change', () => {
    // (Claude Code starts at low; Codex stops at xhigh)
    expect(
      launchChanged({ ...launch, effort: 'minimal' }, { engine: 'claude-code', model: 'sonnet', effort: 'low' }),
    ).toBe(false);
    expect(
      launchChanged(
        { engine: 'codex', model: 'gpt', effort: 'xhigh' },
        { engine: 'codex', model: 'gpt', effort: 'max' },
      ),
    ).toBe(false);
    expect(
      launchChanged({ ...launch, effort: '' }, { engine: 'claude-code', model: 'sonnet', effort: undefined }),
    ).toBe(false);
  });
});
