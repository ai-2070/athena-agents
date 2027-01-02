// The automations page: the list with its switches, building one step by step, settings, saving, a run drawn over the
// steps, running one by hand, and moving the picture around.
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { connectEvents, state } from '../../web/core.ts';
import * as page from '../../web/views/automations.tsx';
import { starterGraph } from '../../shared/automations/graph.ts';
import { replay } from '../../shared/automations/replay.ts';
import { previewRun } from '../../shared/automations/run.ts';
import type { AppState, Automation, AutomationEvent, AutomationGraph, AutomationRun } from '../../shared/types.ts';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const settle = (ms = 30) => act(() => new Promise((r) => setTimeout(r, ms)));

const review: AutomationGraph = {
  schema: 1,
  steps: [
    {
      id: 'trigger',
      kind: 'trigger.event',
      config: {
        events: ['task_moved'],
        only: { join: 'all', clauses: [{ field: 'task.status', op: 'is', value: 'in_review' }] },
      },
    },
    { id: 'ask', kind: 'action.ask', config: { who: 'agent:a1', instruction: 'Review {{task.title}}' } },
    {
      id: 'check',
      kind: 'condition.values',
      config: { join: 'all', clauses: [{ field: 'ask.output', op: 'contains', value: 'good' }] },
    },
    { id: 'notify', kind: 'action.notify', config: { text: 'Fine' } },
  ],
  edges: [
    { from: 'trigger', to: 'ask' },
    { from: 'ask', to: 'check' },
    { from: 'check', to: 'notify', branch: 'yes' },
  ],
};
const saved: Automation = {
  id: 'au1',
  name: 'Reviews',
  description: '',
  graph: review,
  enabled: false,
  cooldownMinutes: 5,
  perDay: 50,
};
const moved = (id: string, title: string, status: string): AutomationEvent => ({
  id,
  type: 'task_moved',
  at: Date.now(),
  by: 'you',
  depth: 0,
  subject: { kind: 'task', id: 't1', title },
  fields: { 'task.title': title, 'task.status': status },
});
const events = [moved('ev1', '#1 Fix login', 'in_review'), moved('ev2', '#2 Other', 'done')];
const run: AutomationRun = {
  id: 'ar1',
  automationId: 'au1',
  automationName: 'Reviews',
  trigger: 'event',
  event: moved('ev1', '#1 Fix login', 'in_review'),
  input: '',
  depth: 1,
  status: 'done',
  graph: review,
  steps: {
    trigger: { status: 'matched' },
    ask: { status: 'done', output: 'Not **ready** yet', link: { kind: 'chat', id: 'c1', agentId: 'a1' } },
    check: { status: 'no', note: 'What "Ask an agent or team" gave: Not ready yet' },
    notify: { status: 'skipped' },
  },
  createdAt: Date.now(),
};

let requests: { method: string; url: string; body: Record<string, unknown> }[];
let el: HTMLElement;
let enabled: boolean;
// what is saved now, past what the tests start with, and who is in the project
let elsewhere: Partial<Automation>;
let who: { id: string; name: string }[];
// the server's events, sent by the test
let socket: { onmessage?: (m: { data: string }) => void } = {};
const serverEvent = (ev: object) => act(async () => socket.onmessage?.({ data: JSON.stringify({ ts: 0, ...ev }) }));
beforeEach(() => {
  document.body.innerHTML = '<div id="modal-root"></div><div id="toasts"></div><section id="view"></section>';
  el = document.getElementById('view')!;
  requests = [];
  enabled = false;
  elsewhere = {};
  who = [{ id: 'a1', name: 'Reviewer' }];
  vi.stubGlobal(
    'WebSocket',
    class {
      constructor() {
        socket = this as typeof socket;
      }
    },
  );
  connectEvents();
  location.hash = '';
  state.data = { project: { id: 'p1', name: 'P' }, agents: [] } as unknown as AppState;
  vi.stubGlobal('fetch', async (url: string, init: RequestInit = {}) => {
    const method = init.method || 'GET';
    const body = init.body ? JSON.parse(String(init.body)) : {};
    requests.push({ method, url, body });
    const json = (v: unknown) => new Response(JSON.stringify(v), { headers: { 'content-type': 'application/json' } });
    const { graph: _graph, steps: _steps, ...listed } = run;
    if (url.includes('task-board-people')) return json({ agents: who, teams: [{ id: 't1', name: 'Crew' }] });
    if (url === '/api/routines') return json([{ id: 'r1', name: 'Tidy' }]);
    if (url.startsWith('/api/automation-events')) return json(events);
    if (url.startsWith('/api/webhooks-setup')) return json({ listening: true });
    if (url.startsWith('/api/webhooks')) return json([]);
    if (url === '/api/automation-runs/ar1') return json(run);
    if (url.startsWith('/api/automation-runs'))
      return json([
        listed,
        { ...listed, id: 'ar2', status: 'skipped', reason: 'It ran for this less than 5 minutes ago.' },
      ]);
    if (url === '/api/automations' && method === 'GET')
      return json([
        { ...saved, enabled, lastRun: listed, problems: 0 },
        { ...saved, id: 'au2', name: 'Broken', lastRun: null, problems: 2 },
      ]);
    if (url === '/api/automation-test') {
      const event = events.find((e) => e.id === body.eventId) || null;
      const a = { ...saved, ...body, id: 'au1' } as Automation;
      const names = new Map([['agent:a1', 'Reviewer']]);
      return json({
        event,
        preview: event && previewRun(a.graph, event, { names }),
        replay: event ? null : replay(a, events, { names }),
      });
    }
    if (url === '/api/automations/au1/run') return json(run);
    if (url === '/api/automations' && method === 'POST') return json({ ...saved, ...body, id: 'au9' });
    if (url === '/api/automations/au1') return json({ ...saved, enabled, ...elsewhere, ...body });
    return new Response('{"error":"no"}', { status: 404 });
  });
});
afterEach(() => {
  act(() => page.unmount());
  vi.unstubAllGlobals();
});

const open = async (...params: string[]) => {
  await act(async () => page.render(el, params));
  await settle(60);
};
const button = (text: string, root: ParentNode = el) =>
  [...root.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent?.trim() === text)!;
const click = async (target: Element | null | undefined) => {
  if (!target) throw new Error('nothing to click');
  await act(async () => (target as HTMLElement).click());
  await settle();
};
const type = (box: HTMLInputElement | HTMLTextAreaElement, text: string) =>
  act(async () => {
    const proto = box instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(proto, 'value')!.set!.call(box, text);
    box.dispatchEvent(new Event('input', { bubbles: true }));
  });
const card = (id: string) => el.querySelector<HTMLButtonElement>(`button[data-step="${id}"]`);
const boxOf = (label: string) => {
  const l = [...el.querySelectorAll('label')].find((x) => x.textContent?.startsWith(label))!;
  return (l.htmlFor ? document.getElementById(l.htmlFor) : l.querySelector('input, textarea')) as HTMLInputElement;
};
const sent = (method: string) => requests.filter((r) => r.method === method);

describe('the list', () => {
  it('shows what each does, how it went and what needs a look, and switches one on', async () => {
    await open();
    expect(el.textContent).toContain('Your automations (2)');
    expect(el.textContent).toContain('Task moved → 1 question → Ask an agent or team, Notify me');
    expect(el.textContent).toContain('Needs a look');
    await click(el.querySelector('.toggle-text'));
    expect(sent('PUT')).toMatchObject([{ url: '/api/automations/au1', body: { enabled: true } }]);
  });
});

describe('a recipe', () => {
  it('opens in the builder unsaved, with who does it left to choose', async () => {
    await open();
    expect(el.querySelector('[data-recipe="review"]')?.textContent).toContain('Choose who reviews.');
    expect(el.querySelector('[aria-label="Use Review finished tasks"]')?.getAttribute('href')).toBe(
      '#/automations/new/review',
    );
    await open('new', 'review');
    expect(el.querySelector<HTMLInputElement>('input[aria-label="Name"]')!.value).toBe('Review finished tasks');
    expect(card('ask')?.textContent).toContain('Needs a look');
    expect(card('change')?.textContent).toContain('Send it back');
    expect(sent('POST')).toEqual([]);
    await click(button('Save'));
    expect(sent('POST')[0].body).toMatchObject({ name: 'Review finished tasks' });
  });
});

describe('building one', () => {
  it('adds steps from the picture, fills them in and saves', async () => {
    await open('new');
    expect(card('trigger')?.textContent).toContain('Task added');
    expect(el.textContent).toContain('Add something for it to do');
    await click(el.querySelector('[data-slot="slot:trigger"]'));
    await click(el.querySelector('[data-kind="condition.values"]'));
    expect(card('check')?.textContent).toContain('Needs a look');
    await type(el.querySelector<HTMLInputElement>('input[aria-label="Compared with"]')!, 'urgent');
    expect(card('check')?.textContent).toContain('Task title contains urgent');
    await click(el.querySelector('[aria-label="Add a step on Yes"]'));
    await click(el.querySelector('[data-kind="action.notify"]'));
    await type(boxOf('Message') as unknown as HTMLTextAreaElement, 'Look at {{task.title}}');
    await type(el.querySelector<HTMLInputElement>('input[aria-label="Name"]')!, 'Urgent ones');
    await click(button('Save'));
    const [post] = sent('POST');
    expect(post).toMatchObject({
      url: '/api/automations',
      body: { name: 'Urgent ones', cooldownMinutes: 5, perDay: 50 },
    });
    expect((post.body.graph as AutomationGraph).edges).toEqual([
      { from: 'trigger', to: 'check' },
      { from: 'check', to: 'notify', branch: 'yes' },
    ]);
    expect(location.hash).toBe('#/automations/au9');
  });

  it('keeps the name of a schedule when its times change after', async () => {
    await open('new');
    await click(card('trigger'));
    await click(el.querySelector('[aria-label="What starts it"]'));
    await click([...document.querySelectorAll('[role="option"]')].find((o) => o.textContent?.includes('schedule')));
    await type(boxOf('Name on its card'), 'Morning check');
    await type(boxOf('Words for this run'), 'hello');
    expect(card('trigger')?.textContent).toContain('Morning check');
    await click(button('Save'));
    expect((sent('POST')[0].body.graph as AutomationGraph).steps[0]).toMatchObject({
      label: 'Morning check',
      config: { schedule: { input: 'hello' } },
    });
  });

  it('one that starts on a webhook has its webhooks beside it once it is saved', async () => {
    await open('au1');
    await click(card('trigger'));
    await click(el.querySelector('[aria-label="What starts it"]'));
    await click([...document.querySelectorAll('[role="option"]')].find((o) => o.textContent?.includes('webhook')));
    expect(card('trigger')?.textContent).toContain('A webhook arrives');
    expect(requests.some((r) => r.url === '/api/webhooks?automationId=au1')).toBe(true);
    expect(el.textContent).toContain('While it is off, what arrives is only kept, to test it with.');
    expect(button('Add webhook')).toBeDefined();
  });

  it('deleting an action closes the gap; a step says who and what in words', async () => {
    await open('au1');
    expect(card('ask')?.textContent).toContain('Reviewer: Review {{task.title}}');
    expect(card('trigger')?.textContent).toContain('Only if Task column is In review');
    expect(button('Save').disabled).toBe(true);
    await click(card('ask'));
    await click(button('Delete step'));
    expect(card('ask')).toBeNull();
    // (the check read its answer: that needs a look now, and it can't be switched on)
    expect(card('check')?.textContent).toContain('Needs a look');
    expect(el.querySelector('[role="switch"]')?.getAttribute('aria-disabled') ?? 'true').toBe('true');
    expect(el.textContent).toContain('Unsaved changes');
    await click(button('Save'));
    expect((sent('PUT')[0].body.graph as AutomationGraph).edges[0]).toEqual({ from: 'trigger', to: 'check' });
  });

  it('an open step follows its schedule and tags when they change elsewhere', async () => {
    const at = (times: string[]): AutomationGraph => ({
      ...review,
      steps: [
        { id: 'trigger', kind: 'trigger.schedule', config: { schedule: { type: 'daily', times } } },
        {
          id: 'make',
          kind: 'action.create_task',
          config: {
            title: 'Tidy',
            description: '',
            assignee: '',
            priority: 'normal',
            status: 'todo',
            tags: [times[0]],
          },
        },
      ] as AutomationGraph['steps'],
      edges: [{ from: 'trigger', to: 'make' }],
    });
    elsewhere = { graph: at(['09:00']) };
    await open('au1');
    await click(card('trigger'));
    expect(el.querySelector('[data-time-picker]')?.textContent).toContain('09:00 AM');
    elsewhere = { graph: at(['18:00']), perDay: 7 };
    await serverEvent({ type: 'automations', id: 'au1' });
    await settle();
    expect(el.querySelector('[data-time-picker]')?.textContent).toContain('06:00 PM');
    await click(card('make'));
    expect(boxOf('Tags').value).toBe('18:00');
    await type(boxOf('Tags'), '18:00, late');
    expect(boxOf('Tags').value).toBe('18:00, late');
    await click(button('Save'));
    const body = sent('PUT')[0].body as { graph: AutomationGraph };
    expect(Object.keys(body)).toEqual(['graph']);
    expect(body.graph.steps[0].config).toMatchObject({ schedule: { times: ['18:00'] } });
  });

  it('an agent made meanwhile counts as there', async () => {
    who = [];
    await open('au1');
    expect(card('ask')?.textContent).toContain('Needs a look');
    who = [{ id: 'a1', name: 'Reviewer' }];
    await serverEvent({ type: 'agents', id: 'a1' });
    await settle(220);
    expect(card('ask')?.textContent).not.toContain('Needs a look');
  });

  it('shows the version put back from History, in place of changes not saved yet', async () => {
    const ok = globalThis.fetch;
    vi.stubGlobal('fetch', async (url: string, init: RequestInit = {}) => {
      const json = (v: unknown) => new Response(JSON.stringify(v), { headers: { 'content-type': 'application/json' } });
      const version = { id: 'v1', at: Date.now(), by: 'you', changes: ['its name'] };
      if (url === '/api/versions/automation/au1')
        return json({ kind: 'automation', id: 'au1', name: 'Reviews', current: 'now', versions: [version] });
      if (url === '/api/versions/automation/au1/v1') return json({ ...version, name: 'Reviews', text: 'then' });
      if (url === '/api/versions/automation/au1/v1/restore') {
        elsewhere = { name: 'As it was' };
        return json({ name: 'As it was' });
      }
      return ok(url, init);
    });
    await open('au1');
    const name = () => el.querySelector<HTMLInputElement>('input[aria-label="Name"]')!;
    await type(name(), 'My edit');
    await click([...el.querySelectorAll('[role="tab"]')].find((t) => t.textContent === 'Settings'));
    await click(button('History'));
    await click([...document.querySelectorAll('.modal button')].find((b) => b.textContent?.includes('its name')));
    await click(button('Restore this version', document));
    await click(button('Restore', document));
    await settle();
    expect(name().value).toBe('As it was');
    expect(button('Save').disabled).toBe(true);
  });

  it('keeps what you change while it saves, as not saved yet', async () => {
    const ok = globalThis.fetch;
    vi.stubGlobal('fetch', async (url: string, init: RequestInit = {}) => {
      const answer = await ok(url, init);
      if (init.method === 'PUT') await new Promise((r) => setTimeout(r, 15));
      return answer;
    });
    await open('au1');
    await type(el.querySelector<HTMLInputElement>('input[aria-label="Name"]')!, 'Reviews 2');
    await act(async () => button('Save').click());
    await type(el.querySelector<HTMLInputElement>('input[aria-label="Name"]')!, 'Reviews 3');
    await settle();
    expect(el.querySelector<HTMLInputElement>('input[aria-label="Name"]')!.value).toBe('Reviews 3');
    expect(el.textContent).toContain('Unsaved changes');
  });

  it('switching on saves what is on the page; the limits are kept in range', async () => {
    await open('au1');
    await click([...el.querySelectorAll('[role="tab"]')].find((t) => t.textContent === 'Settings'));
    const limit = boxOf('At most');
    await type(limit, '900');
    await act(async () => limit.dispatchEvent(new FocusEvent('focusout', { bubbles: true })));
    expect(limit.value).toBe('200');
    await click(el.querySelector('.toggle-text'));
    expect(sent('PUT')[0].body).toEqual({ enabled: true, perDay: 200 });
  });
});

describe('runs', () => {
  it('one is drawn over the steps, with what each gave and where to see it', async () => {
    await open('au1');
    await click([...el.querySelectorAll('[role="tab"]')].find((t) => t.textContent === 'Runs'));
    expect(el.textContent).toContain('It ran for this less than 5 minutes ago.');
    await click(el.querySelector('[data-run="ar1"]'));
    expect(card('ask')?.textContent).toContain('Done');
    expect(card('check')?.textContent).toContain('No');
    expect(card('notify')?.textContent).toContain('Skipped');
    expect(el.querySelector('[data-slot]')).toBeNull();
    const step = el.querySelector('[data-step-run="ask"]')!;
    expect(step.querySelector('strong')?.textContent).toBe('ready');
    expect(step.querySelector('a')?.getAttribute('href')).toBe('#/agents/a1/c1');
    expect(el.querySelector('[data-step-run="notify"]')).toBeNull();
    await click(button('Runs'));
    expect(el.querySelector('[data-slot]')).not.toBeNull();
  });

  it('Test or run asks what to run it on, and says what its checks would turn down', async () => {
    await open('au1');
    await click(button('Test or run'));
    expect(button('Run now').disabled).toBe(true);
    expect(el.querySelector('[data-event="ev2"]')?.textContent).toContain('Its checks would turn this down.');
    await click(el.querySelector('[data-event="ev1"]'));
    await click(button('Run now'));
    expect(sent('POST')).toMatchObject([{ url: '/api/automations/au1/run', body: { eventId: 'ev1' } }]);
    expect(el.textContent).toContain('What it did');
  });
});

it('a run that ended while nothing was connected shows its end once it is back', async () => {
  const ok = globalThis.fetch;
  let status = 'running';
  vi.stubGlobal('fetch', async (url: string, init: RequestInit = {}) =>
    url === '/api/automation-runs/ar1' ? new Response(JSON.stringify({ ...run, status })) : ok(url, init),
  );
  await open('au1');
  await click([...el.querySelectorAll('[role="tab"]')].find((t) => t.textContent === 'Runs'));
  await click(el.querySelector('[data-run="ar1"]'));
  expect(el.textContent).toContain('Running');
  status = 'done';
  const back = () => act(async () => (socket as { onopen?: () => void }).onopen?.());
  await back();
  await back();
  await settle();
  expect(el.textContent).not.toContain('Running');
});

describe('a test', () => {
  it('shows what it would do on the steps as they are on the page, and changes nothing', async () => {
    await open('au1');
    await click(button('Test or run'));
    await click(el.querySelector('[data-event="ev1"]'));
    await click(button('Test'));
    expect(sent('POST')).toMatchObject([
      { url: '/api/automation-test', body: { id: 'au1', eventId: 'ev1', graph: review } },
    ]);
    expect(el.textContent).toContain('It would start');
    expect(el.querySelector('[data-step-run="ask"]')?.textContent).toContain('Reviewer: Review #1 Fix login');
    expect(card('ask')?.textContent).toContain('Would run');
    expect(card('notify')?.textContent).toContain('Might run');
    expect(el.querySelector('[data-slot]')).toBeNull();
    await click(button('Test or run', el.querySelector('h2')!.parentElement!));
    expect(el.querySelector('[data-event="ev1"]')?.getAttribute('aria-checked')).toBe('true');
    await click(el.querySelector('[data-event="ev2"]'));
    await click(button('Test'));
    expect(el.textContent).toContain("It wouldn't start");
    expect(el.textContent).toContain('Task column: Done');
  });

  it('goes over all that happened, and opens one of the starts', async () => {
    await open('au1');
    await click(button('Test or run'));
    await click(button('Test on all of them'));
    expect(el.textContent).toContain('It would have started once.');
    expect(el.textContent).toContain('its checks turned down 1');
    expect(el.querySelector('[data-step-count="notify"]')?.textContent).toContain('maybe once');
    await click(el.querySelector('[data-replay="ev1"]'));
    expect(card('trigger')?.textContent).toContain('Would start');
  });
});

describe('the picture', () => {
  it('zooms with its buttons and shows all of it again', async () => {
    await open('au1');
    await click(el.querySelector('[aria-label="Zoom out"]'));
    expect(el.textContent).toContain('90%');
    await click(el.querySelector('[aria-label="Zoom in"]'));
    await click(el.querySelector('[aria-label="Zoom in"]'));
    expect(el.textContent).toContain('110%');
    await click(el.querySelector('[aria-label="Show all of it"]'));
    expect(el.textContent).toContain('100%');
  });
});

it('a new automation starts empty and off', () => {
  expect(starterGraph().steps).toHaveLength(1);
});
