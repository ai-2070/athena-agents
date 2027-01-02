// Windows with something typed in them: Esc, the X and a click outside ask before it is lost. An untouched one closes at
// once, and so does Cancel.
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { state } from '../../web/core.ts';
import { openBranchBuilder } from '../../web/builder.tsx';
import { openMemories } from '../../web/memories.tsx';
import { openNewProject } from '../../web/projects.tsx';
import { openEditor } from '../../web/skilldialogs.tsx';
import { openTaskComposer } from '../../web/taskboard.tsx';
import * as mcp from '../../web/views/mcp.tsx';
import { openWebhookForm } from '../../web/views/webhook-list.tsx';
import type { AppState, WebhookListing } from '../../shared/types.ts';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const settle = (ms = 40) => act(() => new Promise((r) => setTimeout(r, ms)));
// (a closed window stays a moment while it animates away)
const windows = () => [...document.querySelectorAll<HTMLElement>('#modal-root .modal[data-open]')];
const question = () => windows().find((w) => w.textContent?.includes('What you typed here isn’t saved.'));
const press = async (root: ParentNode, label: string) => {
  await act(async () => [...root.querySelectorAll('button')].find((b) => b.textContent === label)!.click());
  await settle();
};
const box = (selector: string) => windows()[0].querySelector<HTMLInputElement | HTMLTextAreaElement>(selector)!;
const type = async (input: HTMLInputElement | HTMLTextAreaElement, text: string) => {
  await act(async () => {
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(input), 'value')!.set!.call(input, text);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await settle();
};
const esc = async () => {
  await act(
    async () =>
      void windows()
        .at(-1)!
        .dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })),
  );
  await settle();
};
const x = async () => {
  await act(async () => windows().at(-1)!.querySelector<HTMLButtonElement>('button[aria-label="Close"]')!.click());
  await settle();
};

const hook = {
  id: 'w1',
  name: 'Pushes',
  routineId: 'r1',
  enabled: true,
  verify: { preset: 'github' },
  events: ['push'],
  askFirst: true,
  perMinute: 20,
  atOnce: 3,
  keepBodies: true,
  hasSecret: true,
} as unknown as WebhookListing;
const memory = { id: 'm1', text: 'The client is called Northwind.', category: 'fact', by: 'agent', createdAt: 1 };

beforeEach(() => {
  document.body.innerHTML = '<div id="modal-root"></div><div id="toasts"></div><section id="view"></section>';
  state.data = {
    project: { id: 'p1', name: 'Bakery' },
    agents: [{ id: 'a1', name: 'Scout', emoji: '🔭' }],
    projects: [],
    toolGroups: [],
    engines: {},
    secrets: {},
    settings: {},
    runs: [],
    approvals: [],
  } as unknown as AppState;
  vi.stubGlobal('fetch', async (url: string) => {
    const json = (v: unknown) => new Response(JSON.stringify(v));
    if (url.startsWith('/api/skills/voice'))
      // (line breaks a text box reads back in its own way)
      return json({ slug: 'voice', name: 'Voice', description: 'Use it', body: '# One\r\n\r\nTwo', files: [] });
    if (url.startsWith('/api/memories'))
      return json({ owner: 'a1', name: 'Scout', records: [memory], total: 1, live: 1 });
    if (url.startsWith('/api/task-board-people/')) return json({ agents: [], teams: [] });
    if (url === '/api/mcp')
      return json({
        servers: { playwright: { type: 'stdio', command: 'npx', args: ['a b'], env: { K: '' } } },
        presets: [],
        importable: [],
        bridge: {},
      });
    if (url === '/api/tools') return json({ groups: [], tools: [] });
    return json({ servers: {}, root: '/home/me/Athena Agents' });
  });
});
afterEach(async () => {
  act(() => mcp.unmount());
  vi.unstubAllGlobals();
  state.data = null;
});

const server = async (button: string) => {
  const el = document.getElementById('view')!;
  await act(async () => mcp.render(el));
  await settle();
  await press(el, button);
};
const cases: { name: string; open: () => unknown; box: string }[] = [
  { name: 'New task', open: () => openTaskComposer(), box: 'textarea[aria-label="Description"]' },
  { name: 'New project', open: () => openNewProject(), box: '.modal-body input' },
  { name: 'New team', open: () => openBranchBuilder(), box: 'textarea' },
  { name: 'New skill', open: () => openEditor(null, () => {}), box: 'textarea.code' },
  { name: 'New skill, in plain words', open: () => openEditor(null, () => {}), box: '.skill-ask-input' },
  { name: 'Edit skill', open: () => openEditor('voice', () => {}), box: 'textarea.code' },
  { name: 'Add webhook', open: () => openWebhookForm({ routineId: 'r1' }, 'On push'), box: 'input[type=password]' },
  { name: 'Change webhook', open: () => openWebhookForm({ routineId: 'r1' }, 'On push', hook), box: 'input' },
  { name: 'Add MCP server', open: () => server('+ Add server'), box: 'label.field textarea' },
  { name: 'Edit an MCP server', open: () => server('Edit'), box: 'label.field input' },
  { name: 'Memories', open: () => openMemories('a1', 'Scout'), box: 'textarea[aria-label="A new memory"]' },
];
const open = async (c: (typeof cases)[number]) => {
  await c.open();
  await settle(60);
  expect(windows()).toHaveLength(1);
};

describe.each(cases)('$name', (c) => {
  it('closes at once when nothing was typed', async () => {
    await open(c);
    await esc();
    expect(windows()).toHaveLength(0);
  });

  it('asks once before what was typed is lost, and keeps it when you stay', async () => {
    await open(c);
    await type(box(c.box), 'half of it');
    await esc();
    expect(windows()).toHaveLength(2);
    await press(question()!, 'Cancel');
    expect(windows()).toHaveLength(1);
    expect(box(c.box).value).toBe('half of it');
    await x();
    await press(question()!, 'Close');
    expect(windows()).toHaveLength(0);
  });

  // (Memories has no Cancel: its Close button asks too, like MEMORY.md's)
  it('its own button', async () => {
    await open(c);
    await type(box(c.box), 'half of it');
    if (c.name === 'Memories') {
      await press(windows()[0].querySelector('.modal-foot')!, 'Close');
      expect(question()).toBeDefined();
    } else {
      await press(windows()[0].querySelector('.modal-foot')!, 'Cancel');
      expect(windows()).toHaveLength(0);
    }
  });
});

it('a memory being changed in the Memories window counts too', async () => {
  await open(cases.at(-1)!);
  await act(async () => windows()[0].querySelector<HTMLButtonElement>('button[title="Change it"]')!.click());
  await settle();
  await type(box('textarea[aria-label="The memory"]'), 'The client is called Southwind.');
  await x();
  expect(question()).toBeDefined();
});

it('a team with agents picked for it asks, even with no name yet', async () => {
  await open(cases[2]);
  await act(async () => windows()[0].querySelector<HTMLButtonElement>('button[title^="Add Scout"]')!.click());
  await esc();
  expect(question()).toBeDefined();
});
