// The Agents page (React): the list, and the editor's Save, knowledge and Delete.
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { connectEvents, state } from '../../web/core.ts';
import * as agents from '../../web/views/agents.tsx';
import { engineLabel } from '../../web/views/agents.tsx';
import { openProjectMenu } from '../../web/projects.tsx';
import type { Agent, AppState } from '../../shared/types.ts';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const settle = () => act(() => new Promise((r) => setTimeout(r, 30)));

const base = {
  emoji: '🤖',
  color: '#fff',
  description: '',
  systemPrompt: 'Be brief.',
  model: 'sonnet',
  provider: 'openrouter',
  claudeAuth: 'login',
  hermesProfile: '',
  toolGroups: [],
  mcpServers: [],
  workspace: '',
  temperature: '',
  alwaysAllow: [],
  skills: [],
  source: { type: 'custom' },
  pinned: false,
};
const writer = {
  ...base,
  id: 'a1',
  name: 'Writer',
  specialty: 'Posts',
  engine: 'claude-code',
  autonomy: 'auto',
} as unknown as Agent;
const coder = {
  ...base,
  id: 'a2',
  name: 'Coder',
  specialty: 'Code',
  engine: 'eve',
  autonomy: 'full',
  pinned: true,
} as unknown as Agent;
let folders: string[];
// what the editor's agent has besides the writer's (a picture)
let extra: Partial<Agent>;
// the server can't take the picture away
let removeFails: boolean;
let requests: { method: string; url: string; body: unknown }[];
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
  folders = [];
  extra = {};
  removeFails = false;
  requests = [];
  state.data = {
    agents: [writer, coder],
    runs: [],
    toolGroups: [{ id: 'files', label: 'Files', description: 'Read and write' }],
    engines: { 'claude-code': { installed: true } },
    engineList: [
      { id: 'claude-code', label: 'Claude Code' },
      { id: 'eve', label: 'Eve' },
    ],
    secrets: { anthropicKey: { set: false }, openrouterKey: { set: true } },
    settings: { defaults: { claudeModel: 'sonnet', openrouterModel: 'x/y' } },
    project: { id: 'p1', skills: [] },
  } as unknown as AppState;
  vi.stubGlobal('fetch', async (url: string, init: RequestInit = {}) => {
    const method = init.method || 'GET';
    const body = init.body ? JSON.parse(String(init.body)) : null;
    requests.push({ method, url, body });
    const json = (v: unknown) => new Response(JSON.stringify(v));
    if (url === '/api/agents/a1' && method === 'GET')
      return json({
        ...writer,
        ...extra,
        knowledge: { folders },
        knowledgeFiles: [],
        workspacePath: 'C:\\data\\a1',
        tools: [],
      });
    if (url === '/api/agents/a1/picture' && method === 'DELETE')
      return removeFails
        ? new Response(JSON.stringify({ error: 'Disk is full.' }), { status: 500 })
        : json({ ...writer, picture: null });
    if (url === '/api/agents/a1/knowledge' && method === 'POST') {
      folders = [...folders, body.folder];
      return json({ ok: true });
    }
    if (url === '/api/agents/gone') return new Response('{"error":"No such agent."}', { status: 404 });
    if (url === '/api/mcp') return json({ servers: { github: {} } });
    if (url.startsWith('/api/models'))
      return json([
        { id: 'openai/gpt-example', name: 'GPT example', tools: true },
        { id: 'anthropic/claude-example', name: 'Claude example', tools: true },
      ]);
    if (url.startsWith('/api/memory')) return json({ text: '', updatedAt: 0 });
    return json(
      url.includes('/hermes') || url.includes('/workflows') || url.includes('/openclaw') || url.includes('/models')
        ? []
        : { ok: true },
    );
  });
});
afterEach(() => {
  act(() => agents.unmount());
  vi.unstubAllGlobals();
});

const open = async (params: string[] = []) => {
  await act(async () => agents.render(el, params));
  await settle();
};
const btn = (root: ParentNode, text: string) =>
  [...root.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent?.trim() === text)!;
const type = (input: HTMLInputElement | HTMLTextAreaElement, text: string) =>
  act(async () => {
    const proto = input instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(proto, 'value')!.set!.call(input, text);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
const field = (label: string) =>
  [...el.querySelectorAll('label.field')]
    .find((f) => f.querySelector('span')?.textContent === label)!
    .querySelector<HTMLInputElement>('input, textarea, select')!;

describe('engineLabel()', () => {
  it('names the engine and, for some, which provider or profile', () => {
    expect(engineLabel({ engine: 'claude-code' })).toBe('Claude Code');
    expect(engineLabel({ engine: 'eve', provider: 'ollama' })).toContain('ollama');
  });
});

describe('the agents list', () => {
  it('shows each agent with Chat and Edit links, and searches them', async () => {
    await open();
    const cards = [...el.querySelectorAll('.card')];
    expect(cards.map((c) => c.querySelector('.card-title')!.textContent)).toEqual(['Writer', 'Coder']);
    expect([...cards[0].querySelectorAll('.card-foot a')].map((a) => a.getAttribute('href'))).toEqual([
      '#/agents/a1',
      '#/agents/a1/edit',
    ]);
    expect(cards[1].querySelector('[aria-label="pinned"]')).not.toBeNull();
    expect(cards[1].querySelector('.card-foot button')).toBeNull(); // no terminal for API models
    await type(el.querySelector<HTMLInputElement>('input[aria-label="Search agents"]')!, 'code');
    expect([...el.querySelectorAll('.card-title')].map((t) => t.textContent)).toEqual(['Coder']);
    await type(el.querySelector<HTMLInputElement>('input[aria-label="Search agents"]')!, '');
  });
});

describe('the overview: kinds of agents and their models', () => {
  const lib = (id: string, name: string, division: string, extra: Partial<Agent> = {}) =>
    ({
      ...base,
      id,
      name,
      specialty: '',
      engine: 'claude-code',
      autonomy: 'auto',
      source: { type: 'library', division },
      ...extra,
    }) as unknown as Agent;
  const cardNames = () => [...el.querySelectorAll('.card-title')].map((t) => t.textContent);
  beforeEach(() => {
    state.data!.agents = [
      writer,
      coder,
      lib('a3', 'Seller', 'sales'),
      lib('a4', 'Seller 2', 'sales', { model: 'opus' }),
      lib('a5', 'Mapper', 'gis'),
    ];
  });

  it('counts the agents, by category and by model, and a click shows only those (again: all)', async () => {
    await open();
    expect(el.querySelector('.agents-total')!.textContent).toBe('5');
    const legend = [...el.querySelectorAll<HTMLButtonElement>('.agents-cat-legend button')];
    expect(legend.map((b) => b.textContent)).toEqual(['Sales2', 'Your own2', 'GIS1']); // (the same count: by name)
    expect(el.querySelectorAll('.agents-cat-bar button')).toHaveLength(3);
    await act(async () => legend[0].click());
    expect(cardNames()).toEqual(['Seller', 'Seller 2']);
    expect(el.querySelector('.agents-pick')!.textContent).toContain('Sales');
    // a click on it again, or on the chip, shows every agent
    await act(async () => el.querySelector<HTMLButtonElement>('.agents-pick')!.click());
    expect(cardNames()).toHaveLength(5);
    // the models: Sonnet (the default too), Opus, and the Eve model without its provider part
    const models = [...el.querySelectorAll<HTMLButtonElement>('.agents-models button')];
    expect(models.map((b) => b.getAttribute('aria-label'))).toEqual([
      'Sonnet on Claude Code: 3 of 5 agents',
      'Opus on Claude Code: 1 of 5 agents',
      'Sonnet on Eve: 1 of 5 agents',
    ]);
    await act(async () => models[1].click());
    expect(cardNames()).toEqual(['Seller 2']);
    await act(async () => models[1].click());
    expect(cardNames()).toHaveLength(5);
  });

  it("an engine tile on the Station links to that engine's agents", async () => {
    location.hash = '#/agents?uses=openrouter';
    await open();
    expect(cardNames()).toEqual(['Coder']);
    expect(el.querySelector('.agents-pick')!.textContent).toContain('On OpenRouter');
    await act(async () => el.querySelector<HTMLButtonElement>('.agents-pick')!.click());
    expect(cardNames()).toHaveLength(5);
    expect(location.hash).toBe('#/agents');
  });

  it('has no overview with only one agent', async () => {
    state.data!.agents = [writer];
    await open();
    expect(el.querySelector('.agents-overview')).toBeNull();
  });
});

describe('the agent editor', () => {
  it('shows engine, autonomy and MCP marks, and puts effort beside the model', async () => {
    await open(['a1', 'edit']);
    for (const label of ['Brain', 'Autonomy', 'MCP servers']) {
      const group = el.querySelector(`[aria-label="${label}"]`)!;
      for (const button of group.querySelectorAll('button')) expect(button.querySelector('svg, img')).not.toBeNull();
    }
    const effort = el.querySelector('[aria-label="Effort"]')!.closest('.field')!;
    expect(effort.parentElement!.querySelector('[role="combobox"]')).not.toBeNull();
    expect(effort.parentElement!.querySelector('input')).not.toBeNull();
  });

  it('shows the engine and autonomy as tiles you pick, and saves the choice', async () => {
    await open(['a1', 'edit']);
    const checked = (label: string) => el.querySelector(`[aria-label="${label}"] [aria-checked="true"]`)?.textContent;
    expect(checked('Brain')).toBe('Claude Code');
    expect(checked('Autonomy')).toContain('Auto');
    await act(async () =>
      [...el.querySelectorAll<HTMLButtonElement>('[aria-label="Autonomy"] button')]
        .find((b) => b.textContent?.startsWith('Ask first'))!
        .click(),
    );
    expect(checked('Autonomy')).toContain('Ask first');
    expect(el.textContent).toContain('Not saved yet');
    await act(async () => btn(el, 'Save').click());
    await settle();
    expect(requests.find((r) => r.method === 'PUT' && r.url === '/api/agents/a1')!.body).toMatchObject({
      autonomy: 'ask',
    });
  });

  it('enables Save once something changes, and saves the agent', async () => {
    await open(['a1', 'edit']);
    const save = btn(el, 'Save');
    expect(save.disabled).toBe(true);
    await type(field('Name'), 'Writer Pro');
    expect(save.disabled).toBe(false);
    await act(async () => save.click());
    await settle();
    expect(requests.find((r) => r.method === 'PUT' && r.url === '/api/agents/a1')!.body).toMatchObject({
      name: 'Writer Pro',
    });
    expect(btn(el, 'Save').disabled).toBe(true);
  });

  it('picks an emoji and saves it with the agent', async () => {
    await open(['a1', 'edit']);
    await act(async () => el.querySelector<HTMLButtonElement>('button[aria-label="Choose emoji"]')!.click());
    await settle();
    await type(document.querySelector<HTMLInputElement>('input[aria-label="Search emoji"]')!, 'fox');
    await act(async () => document.querySelector<HTMLButtonElement>('button[aria-label="Fox"]')!.click());
    expect(el.querySelector<HTMLButtonElement>('button[aria-label="Choose emoji"]')!.textContent).toContain('🦊');
    await act(async () => btn(el, 'Save').click());
    await settle();
    expect(requests.find((r) => r.method === 'PUT' && r.url === '/api/agents/a1')!.body).toMatchObject({ emoji: '🦊' });
  });

  it('lets you search listed models or enter an id of your own', async () => {
    await open(['a1', 'edit']);
    await act(async () => el.querySelector<HTMLButtonElement>('button[aria-label="Show models"]')!.click());
    await settle();
    expect(document.body.textContent).toContain('openai/gpt-example');
    const input = el.querySelector<HTMLInputElement>('input[aria-labelledby="agent-model-label"]')!;
    await type(input, 'gpt');
    await settle();
    await act(async () =>
      [...document.querySelectorAll<HTMLElement>('[role="option"]')]
        .find((o) => o.textContent?.includes('openai/gpt-example'))!
        .click(),
    );
    expect(input.value).toBe('openai/gpt-example');
    await type(input, 'custom/model');
    await act(async () => btn(el, 'Save').click());
    await settle();
    expect(requests.find((r) => r.method === 'PUT' && r.url === '/api/agents/a1')!.body).toMatchObject({
      model: 'custom/model',
    });
  });

  it('asks before another project opens over unsaved edits, and sends nothing when you stay', async () => {
    Element.prototype.getAnimations ??= () => [];
    const projects = [
      { id: 'p1', name: 'Alpha' },
      { id: 'p2', name: 'Beta' },
    ];
    state.data = { ...state.data!, project: { ...projects[0], skills: [] }, projects } as unknown as AppState;
    let opened = 'p1';
    const was = globalThis.fetch;
    vi.stubGlobal('fetch', async (url: string, init: RequestInit = {}) => {
      if (url === '/api/projects/p2/activate') opened = 'p2';
      if (url === '/api/state')
        return new Response(
          JSON.stringify({ ...state.data!, project: { ...projects.find((p) => p.id === opened)!, skills: [] } }),
        );
      return was(url, init);
    });
    const sent = () => requests.filter((r) => r.url === '/api/projects/p2/activate').length;
    const pick = async () => {
      await act(async () => openProjectMenu(document.body));
      await settle();
      await act(async () =>
        document.querySelector<HTMLButtonElement>('.proj-menu [data-id="p2"] .st-menu-item')!.click(),
      );
      await settle();
    };
    const press = async (text: string) => {
      await act(async () => btn(document.querySelector('.modal')!, text).click());
      await act(() => new Promise((r) => setTimeout(r, 540)));
    };
    await open(['a1', 'edit']);
    await type(field('Name'), 'Unsaved A edit');
    await pick();
    expect(document.querySelectorAll('.modal')).toHaveLength(1);
    await press('Cancel');
    expect(sent()).toBe(0);
    expect(field('Name').value).toBe('Unsaved A edit');
    await pick();
    await press('Leave');
    expect(sent()).toBe(1);
    expect(document.querySelector('.modal')).toBeNull();
    expect(field('Name').value).toBe('Writer');
    expect(btn(el, 'Save').disabled).toBe(true);
  });

  // (from another tab, or by the server: too late to ask)
  it('a project opened elsewhere loads the editor again from it, never saving the old form into it', async () => {
    await open(['a1', 'edit']);
    await type(field('Name'), 'Unsaved A edit');
    const loads = () => requests.filter((r) => r.method === 'GET' && r.url === '/api/agents/a1').length;
    const before = loads();
    await act(async () => {
      state.data = { ...state.data!, project: { id: 'p2', skills: [] } } as unknown as AppState;
      for (const fn of state.listeners) fn(state.data);
    });
    await settle();
    expect(loads()).toBeGreaterThan(before);
    expect(field('Name').value).toBe('Writer');
    expect(btn(el, 'Save').disabled).toBe(true);
  });

  it('a folder linked as knowledge stays linked when you then save the agent', async () => {
    await open(['a1', 'edit']);
    await act(async () => btn(el, 'Link a folder').click());
    const path = document.querySelector<HTMLInputElement>('#modal-root .modal-body input')!;
    await type(path, 'C:\\brand');
    await act(async () => btn(document.querySelector('#modal-root')!, 'Save').click());
    await settle();
    expect(el.textContent).toContain('C:\\brand');
    await type(field('Specialty'), 'Long posts');
    await act(async () => btn(el, 'Save').click());
    await settle();
    // (the folder is saved already: Save leaves it alone)
    expect(requests.find((r) => r.method === 'PUT' && r.url === '/api/agents/a1')!.body).toEqual({
      specialty: 'Long posts',
    });
  });

  it('follows what is saved elsewhere, and a save leaves that alone', async () => {
    await open(['a1', 'edit']);
    await type(field('Name'), 'Writer Pro');
    // (an "Always allow" in Needs you, and the Brain changed the specialty)
    extra = { alwaysAllow: ['run_command'], specialty: 'Long posts' };
    await serverEvent({ type: 'agents', id: 'a1' });
    await settle();
    expect(field('Name').value).toBe('Writer Pro');
    expect(field('Specialty').value).toBe('Long posts');
    expect(el.textContent).toContain('run_command');
    await act(async () => btn(el, 'Save').click());
    await settle();
    expect(requests.find((r) => r.method === 'PUT' && r.url === '/api/agents/a1')!.body).toEqual({
      name: 'Writer Pro',
    });
  });

  it('sends a field you emptied as empty', async () => {
    await open(['a1', 'edit']);
    await type(field('Specialty'), '');
    await act(async () => btn(el, 'Save').click());
    await settle();
    expect(requests.find((r) => r.method === 'PUT' && r.url === '/api/agents/a1')!.body).toEqual({ specialty: '' });
  });

  it('takes a working folder with a space in it', async () => {
    await open(['a1', 'edit']);
    for (const c of 'C:/My Work ') await type(field('Working folder'), field('Working folder').value + c);
    expect(field('Working folder').value).toBe('C:/My Work ');
    await act(async () => btn(el, 'Save').click());
    await settle();
    expect(requests.find((r) => r.method === 'PUT' && r.url === '/api/agents/a1')!.body).toEqual({
      workspace: 'C:/My Work',
    });
    expect(btn(el, 'Save').disabled).toBe(true);
  });

  it('keeps what you type while it saves as not saved yet', async () => {
    const ok = globalThis.fetch;
    vi.stubGlobal('fetch', async (url: string, init: RequestInit = {}) => {
      const answer = await ok(url, init);
      if (init.method === 'PUT') await new Promise((r) => setTimeout(r, 15));
      return answer;
    });
    await open(['a1', 'edit']);
    await type(field('Name'), 'Writer Pro');
    await act(async () => btn(el, 'Save').click());
    await type(field('Name'), 'Writer Pro Max');
    await settle();
    expect(field('Name').value).toBe('Writer Pro Max');
    expect(btn(el, 'Save').disabled).toBe(false);
  });

  it('says so when the agent is gone', async () => {
    await open(['gone', 'edit']);
    expect(el.textContent).toContain('That agent no longer exists.');
    expect(el.querySelector('a')?.getAttribute('href')).toBe('#/agents');
  });

  it('says how many files were added, and the same file can be picked again', async () => {
    await open(['a1', 'edit']);
    const box = el.querySelector<HTMLInputElement>('input[type="file"][multiple]')!;
    const pick = async (files: File[]) => {
      Object.defineProperty(box, 'files', { configurable: true, value: files });
      await act(async () => box.dispatchEvent(new Event('change', { bubbles: true })));
      await settle();
    };
    const big = new File(['x'], 'big.txt');
    Object.defineProperty(big, 'size', { value: 6_000_000 });
    await pick([big]);
    expect(document.getElementById('toasts')!.textContent).toContain('big.txt is over 5 MB');
    expect(document.getElementById('toasts')!.textContent).not.toContain('Added');
    await pick([new File(['x'], 'a.txt'), new File(['y'], 'b.txt')]);
    expect(document.getElementById('toasts')!.textContent).toContain('Added 2 files');
    expect(box.value).toBe('');
  });

  it('warns before leaving with changes not saved', async () => {
    await open(['a1', 'edit']);
    const asks = () => !window.dispatchEvent(new Event('beforeunload', { cancelable: true }));
    expect(asks()).toBe(false);
    await type(field('Specialty'), 'Changed');
    expect(asks()).toBe(true);
    await act(async () => btn(el, 'Save').click());
    await settle();
    expect(asks()).toBe(false);
  });

  it('offers a picture or GIF, and without one shows the emoji', async () => {
    await open(['a1', 'edit']);
    expect(btn(el, 'Picture or GIF…')).toBeTruthy();
    expect(btn(el, 'Back to the emoji')).toBeUndefined();
    expect(el.querySelector('.avatar img')).toBeNull();
    expect(el.querySelector('.avatar')!.textContent).toContain('🤖');
  });

  it('shows its picture, and Back to the emoji takes it away at once', async () => {
    extra = { picture: { ext: 'gif', at: 7 } };
    await open(['a1', 'edit']);
    expect(el.querySelector('.avatar img')!.getAttribute('src')).toContain('/api/agents/a1/picture');
    await act(async () => btn(el, 'Back to the emoji').click());
    await settle();
    expect(requests.some((r) => r.method === 'DELETE' && r.url === '/api/agents/a1/picture')).toBe(true);
    expect(el.querySelector('.avatar img')).toBeNull();
    expect(btn(el, 'Picture or GIF…')).toBeTruthy();
    // (nothing else changed: Save stays off)
    expect(btn(el, 'Save').disabled).toBe(true);
  });

  const pickFox = async () => {
    await act(async () => el.querySelector<HTMLButtonElement>('button[aria-label="Choose emoji"]')!.click());
    await settle();
    await type(document.querySelector<HTMLInputElement>('input[aria-label="Search emoji"]')!, 'fox');
    await act(async () => document.querySelector<HTMLButtonElement>('button[aria-label="Fox"]')!.click());
    await settle();
  };
  const pictureDeleted = () => requests.some((r) => r.method === 'DELETE' && r.url === '/api/agents/a1/picture');

  it('picking an emoji goes back to the emoji from a picture, but only on Save', async () => {
    extra = { picture: { ext: 'png', at: 7 } };
    await open(['a1', 'edit']);
    await pickFox();
    // shown at once, but the picture is still there until Save
    expect(pictureDeleted()).toBe(false);
    expect(el.querySelector<HTMLButtonElement>('button[aria-label="Choose emoji"]')!.textContent).toContain('🦊');
    expect(el.textContent).toContain("The emoji takes the picture's place when you save.");
    await act(async () => btn(el, 'Save').click());
    await settle();
    const put = requests.findIndex((r) => r.method === 'PUT' && r.url === '/api/agents/a1');
    const del = requests.findIndex((r) => r.method === 'DELETE' && r.url === '/api/agents/a1/picture');
    expect(put).toBeGreaterThanOrEqual(0);
    expect(del).toBeGreaterThan(put);
    expect(btn(el, 'Picture or GIF…')).toBeTruthy();
  });

  it('stays not saved, and on the page, when the picture could not be taken away', async () => {
    extra = { picture: { ext: 'png', at: 7 } };
    removeFails = true;
    location.hash = '#/agents/a1/edit';
    await open(['a1', 'edit']);
    await pickFox();
    await act(async () => btn(el, 'Chat').click());
    await settle();
    expect(pictureDeleted()).toBe(true);
    expect(location.hash).toBe('#/agents/a1/edit');
    expect(el.textContent).toContain('Not saved yet');
    expect(btn(el, 'Save').disabled).toBe(false);
    // the server can now: Save tries again
    removeFails = false;
    await act(async () => btn(el, 'Save').click());
    await settle();
    expect(el.textContent).not.toContain('Not saved yet');
    expect(el.querySelector('.avatar img')).toBeNull();
  });

  it('keeps the picture when you change your mind after picking an emoji', async () => {
    extra = { picture: { ext: 'png', at: 7 } };
    await open(['a1', 'edit']);
    await pickFox();
    await act(async () => btn(el, 'Keep the picture').click());
    expect(el.querySelector('.avatar img')).toBeTruthy();
    await act(async () => btn(el, 'Save').click());
    await settle();
    expect(pictureDeleted()).toBe(false);
  });

  it('deletes the agent only after you confirm', async () => {
    await open(['a1', 'edit']);
    await act(async () => btn(el, 'Delete').click());
    await act(async () => btn(document.querySelector('.modal-foot')!, 'Delete').click());
    await settle();
    expect(requests.some((r) => r.method === 'DELETE' && r.url === '/api/agents/a1')).toBe(true);
    expect(location.hash).toBe('#/agents');
  });
});
