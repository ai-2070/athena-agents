// Automations over oRPC (server/api/automations.ts): made off, changed, switched on only when complete, run, looked
// back at and deleted; their versions; and what a project folder and a backup bring back: the same steps, off.
import fs from 'node:fs';
import http from 'node:http';
import type net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { automationRunDone } from '../../server/automations/engine.ts';
import { cleanAutomation } from '../../server/automations/clean.ts';
import * as backup from '../../server/backup.ts';
import { graphCode } from '../../server/automations/store.ts';
import { asText } from '../../server/history.ts';
import { newAgent } from '../../server/library.ts';
import { createProject } from '../../server/projects.ts';
import * as sync from '../../server/projectsync.ts';
import { handleRpc } from '../../server/rpc.ts';
import { activeProject, agents, automationRuns, automations, chats, setActiveProject } from '../../server/store.ts';
import { happened } from '../../server/automations/events.ts';
import { addStep, starterGraph } from '../../shared/automations/graph.ts';
import type { AutomationTest } from '../../shared/automations/replay.ts';
import type {
  Automation,
  AutomationGraph,
  AutomationListing,
  AutomationRun,
  AutomationRunListing,
  DeletedItem,
  VersionHistory,
} from '../../shared/types.ts';

let base = '';
const server = http.createServer(async (req, res) => {
  if (!(await handleRpc(req, res, '/api'))) res.writeHead(404).end();
});
beforeAll(async () => {
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${(server.address() as net.AddressInfo).port}/api`;
});
afterAll(() => new Promise<void>((resolve) => server.close(() => resolve())));

async function send<T = { error?: string }>(method: string, p: string, body?: unknown) {
  const r = await fetch(base + p, {
    method,
    headers: { 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: r.status, json: (await r.json()) as T };
}

/** Asks an agent about each task that moves to In review. */
function asks(agentId: string, instruction: string): AutomationGraph {
  return {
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
      { id: 'ask', kind: 'action.ask', config: { who: `agent:${agentId}`, instruction } },
    ],
    edges: [{ from: 'trigger', to: 'ask' }],
  };
}
/** Run by hand: says hello. */
function hello(text = 'Hello'): AutomationGraph {
  const g: AutomationGraph = { ...starterGraph(), steps: [{ id: 'trigger', kind: 'trigger.manual', config: {} }] };
  const r = addStep(g, 'trigger', 'action.notify');
  for (const s of r.graph.steps) if (s.kind === 'action.notify') s.config.text = text;
  return r.graph;
}
const folder = (name: string) => path.join(os.tmpdir(), `athena-automations-${process.pid}-${name}`);

describe('testing one', () => {
  it('shows what it would do without doing it, on one thing or on the log, and notes which steps were tested', async () => {
    const agent = newAgent({ name: 'Reviewer' });
    const move = (id: string, status: string) =>
      happened({
        type: 'task_moved',
        by: 'you',
        depth: 0,
        subject: { kind: 'task', id, title: `#1 ${id}` },
        fields: { 'task.title': id, 'task.status': status },
      });
    const event = move('login', 'in_review');
    move('logout', 'todo');
    const made = automations.save({
      name: 'Reviews',
      description: '',
      graph: asks(agent.id, 'Review {{task.title}}'),
      enabled: false,
      cooldownMinutes: 5,
      perDay: 50,
    });
    const test = (body: object) => send<AutomationTest>('POST', '/automation-test', body);
    // other steps than the saved ones: the saved ones aren't tested by that
    const draft = await test({
      id: made.id,
      graph: asks(agent.id, 'Look at {{task.title}}'),
      eventId: event.id,
    });
    expect(draft.json.preview).toMatchObject({ starts: true, steps: { ask: { note: 'Reviewer: Look at login' } } });
    expect(automations.get(made.id)?.tested).toBeUndefined();
    const all = await test({ id: made.id });
    expect(all.json).toMatchObject({
      event: null,
      preview: null,
      replay: { events: 2, turnedDown: 1, starts: [{ eventId: event.id, title: '#1 login', would: 1 }] },
    });
    expect(automations.get(made.id)?.tested).toBe(graphCode(made.graph));
    expect((await test({ graph: hello() })).json.preview?.steps.notify).toEqual({ status: 'would', note: 'Hello' });
    expect((await test({ graph: asks('nobody', 'Hi') })).json).toEqual({
      error: expect.stringMatching(/^It isn't ready to test: /),
    });
    expect((await test({ id: made.id, eventId: 'gone' })).status).toBe(404);
    expect((await test({ id: 'gone' })).status).toBe(404);
    // nothing ran, and nobody was asked
    expect(automationRuns.list().filter((r) => r.automationId === made.id)).toEqual([]);
    expect(chats.list(agent.id)).toEqual([]);
    automations.remove(made.id);
    agents.remove(agent.id);
  });
});

describe('automations over oRPC', () => {
  it('are made off, refuse to go on half done, run, and are deleted with their runs', async () => {
    const made = await send<Automation>('POST', '/automations', { name: 'Greeter' });
    expect(made.json).toMatchObject({ name: 'Greeter', enabled: false, createdBy: 'you' });
    const at = `/automations/${made.json.id}`;
    expect(await send('PUT', at, { enabled: true })).toEqual({
      status: 400,
      json: { error: expect.stringMatching(/^It isn't ready to switch on: /) },
    });
    expect((await send<AutomationListing[]>('GET', '/automations')).json[0]).toMatchObject({
      lastRun: null,
      problems: expect.any(Number),
    });
    const on = await send<Automation>('PUT', at, { graph: hello(), enabled: true, cooldownMinutes: -4, perDay: 9999 });
    expect(on.json).toMatchObject({ enabled: true, cooldownMinutes: 0, perDay: 200 });
    const run = await send<AutomationRun>('POST', `${at}/run`, {});
    expect(run.status).toBe(200);
    await automationRunDone(run.json.id);
    const runs = (await send<AutomationRunListing[]>('GET', `/automation-runs?automationId=${made.json.id}`)).json;
    expect(runs).toMatchObject([{ id: run.json.id, status: 'done' }]);
    expect(runs[0]).not.toHaveProperty('graph');
    expect((await send<AutomationRun>('GET', `/automation-runs/${run.json.id}`)).json.steps.notify.output).toBe(
      'Hello',
    );
    expect((await send<AutomationListing[]>('GET', '/automations')).json[0]).toMatchObject({
      lastRun: { status: 'done' },
      problems: 0,
    });
    expect((await send('POST', `/automation-runs/${run.json.id}/stop`)).json).toEqual({ ok: false });
    expect((await send('DELETE', at)).json).toEqual({ ok: true });
    expect((await send('GET', at)).status).toBe(404);
    expect((await send('GET', `/automation-runs/${run.json.id}`)).status).toBe(404);
    expect((await send('PUT', at, { name: 'x' })).status).toBe(404);
  });

  it('refuse steps of the wrong shape in plain words', async () => {
    const bad = (graph: unknown) => send('POST', '/automations', { graph });
    expect((await bad({ steps: [{ id: 'a', kind: 'action.delete_everything', config: {} }] })).json.error).toMatch(
      /There is no step of that kind/,
    );
    expect((await bad({ steps: [] })).json.error).toMatch(/needs a trigger/);
    expect((await send('POST', '/automations', { enabled: 'yes' })).json.error).toBe('enabled must be true or false.');
  });

  it('keep versions: an earlier one comes back, and a deleted one comes back off', async () => {
    const { json: a } = await send<Automation>('POST', '/automations', {
      name: 'Versioned',
      graph: hello('One'),
      enabled: true,
    });
    await send('PUT', `/automations/${a.id}`, { graph: hello('Two') });
    await send('PUT', `/automations/${a.id}`, { enabled: false });
    await send('PUT', `/automations/${a.id}`, { enabled: true });
    const history = (await send<VersionHistory>('GET', `/versions/automation/${a.id}`)).json;
    // (switching it on and off isn't a version)
    expect(history.versions.map((v) => v.changes)).toEqual([['steps']]);
    expect(history.current).toContain('text: Two');
    await send('POST', `/versions/automation/${a.id}/${history.versions[0].id}/restore`);
    expect(automations.get(a.id)).toMatchObject({ enabled: true, graph: hello('One') });
    await send('DELETE', `/automations/${a.id}`);
    const deleted = (await send<DeletedItem[]>('GET', '/versions/automation')).json;
    expect(deleted[0]).toMatchObject({ id: a.id, name: 'Versioned' });
    expect((await send('POST', `/versions/automation/${a.id}/undelete`)).status).toBe(200);
    expect(automations.get(a.id)).toMatchObject({ name: 'Versioned', enabled: false });
  });
});

describe('an automation from elsewhere', () => {
  it('is checked step by step, and comes back off', () => {
    const raw = {
      id: 'x',
      name: 'Theirs',
      graph: hello(),
      enabled: true,
      tested: 'abc',
      createdBy: 'root',
      cooldownMinutes: 'soon',
    };
    expect(cleanAutomation(raw, 'mine')).toEqual({
      id: 'mine',
      name: 'Theirs',
      description: '',
      graph: hello(),
      enabled: false,
      cooldownMinutes: 5,
      perDay: 50,
      createdBy: 'you',
    });
    for (const bad of [null, 5, { ...raw, name: '' }, { ...raw, graph: { steps: [{ id: 'a', kind: 'x' }] } }])
      expect(cleanAutomation(bad, 'mine')).toBeNull();
    expect(cleanAutomation(raw, '../up')).toBeNull();
  });

  it('comes with its project folder and its backup, versions too', async () => {
    const p = await createProject({ name: 'Rules', mode: 'new', folder: folder('rules') });
    setActiveProject(p.id);
    newAgent({ name: 'Someone' });
    const { json: a } = await send<Automation>('POST', '/automations', {
      name: 'Kept',
      graph: hello('One'),
      enabled: true,
    });
    await send('PUT', `/automations/${a.id}`, { graph: hello('Two') });
    sync.saveProject(p.id);
    const file = backup.createBackup(p.id);
    expect(file.summary.automations).toBe(1);

    const copied = folder('copy');
    fs.cpSync(p.brainPath, copied, { recursive: true });
    const copy = await createProject({ name: 'Copy', mode: 'existing', folder: copied });
    sync.restoreInto(copy.id, copied);
    setActiveProject(copy.id);
    const back = async () => {
      expect(automations.list()).toMatchObject([{ id: a.id, name: 'Kept', enabled: false, graph: hello('Two') }]);
      expect((await send<VersionHistory>('GET', `/versions/automation/${a.id}`)).json.versions).toHaveLength(1);
    };
    await back();

    const { restored } = await backup.restoreBackup(fs.readFileSync(file.file), { name: 'Restored rules' });
    expect(activeProject().name).toBe('Restored rules');
    expect(restored.automations).toBe(1);
    await back();
  });

  it('reads as text with every setting', () => {
    const text = asText('automation', { ...cleanAutomation({ name: 'T', graph: hello('a\nb') }, 't')! });
    expect(text).toContain('Name: T');
    expect(text).toContain('When I run it: Only with Run now');
    expect(text).toMatch(/text: a\n\s+b/);
  });
});
