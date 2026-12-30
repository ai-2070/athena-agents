// What tasks, posts and routines tell the automations: which event, who did it, and how long a chain it is part of.
import { AsyncLocalStorage } from 'node:async_hooks';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { until } from './wait.ts';
import {
  causedBy,
  causeOf,
  currentCause,
  depthOf,
  forget,
  happened,
  ledBy,
  onEvent,
  recentEvents,
  remember,
  workingOn,
} from '../../server/automations/events.ts';
import type { Cause } from '../../server/automations/events.ts';
import { newAgent } from '../../server/library.ts';
import { createProject } from '../../server/projects.ts';
import { activeProject, automations, routines, setActiveProject, withProject } from '../../server/store.ts';
import { approvePost, draftPost, rejectPost } from '../../server/social.ts';
import { startRoutine } from '../../server/routines.ts';
import {
  addBoardComment,
  addBoardTask,
  boardTask,
  changeBoardTask,
  editBoardTask,
  rerankBoardTasks,
  restoredBoard,
} from '../../server/taskboard.ts';
import type { AutomationEvent } from '../../shared/types.ts';

const settled = () => new Promise((r) => setTimeout(r, 20));
const heard: { project: string; e: AutomationEvent }[] = [];
beforeEach(async () => {
  await settled();
  heard.length = 0;
  onEvent((e) => void heard.push({ project: activeProject().id, e }));
});
afterEach(() => onEvent(null));
const types = () => heard.map((h) => h.e.type);
const running = (depth: number): Cause => ({ automationId: 'au1', runId: 'ar1', depth, going: true });

describe('tasks', () => {
  it('say when one is added, moved, given to someone and tagged, in their own project', async () => {
    const a = await createProject({ name: 'Events A' });
    const open = await createProject({ name: 'Events open' });
    setActiveProject(open.id);
    const agent = withProject(a, () => newAgent({ name: 'Reviewer', toolGroups: [] }));
    const t = addBoardTask(a.id, { title: 'Fix login', tags: ['Bug'] });
    changeBoardTask(a.id, t.id, { status: 'in_review', assignee: `agent:${agent.id}`, addTags: ['urgent'] });
    await settled();
    expect(types()).toEqual(['task_added', 'task_moved', 'task_assigned', 'task_tagged']);
    expect(new Set(heard.map((h) => h.project))).toEqual(new Set([a.id]));
    expect(heard[1].e).toMatchObject({
      by: 'you',
      depth: 0,
      subject: { kind: 'task', id: t.id, title: '#1 Fix login' },
      fields: {
        'task.from': 'todo',
        'task.status': 'in_review',
        'task.assigneeName': 'Reviewer',
        'task.tags': ['Bug', 'urgent'],
      },
    });
    expect(heard[3].e.fields['task.newTags']).toEqual(['urgent']);
    expect(withProject(a, recentEvents).map((e) => e.type)).toEqual(types());
    expect(recentEvents()).toEqual([]);
  });
  it('say nothing about an edit, a comment, a new place in the column or taking someone off', async () => {
    const p = activeProject();
    const t = addBoardTask(p.id, { title: 'Quiet', assignee: 'you' });
    await settled();
    heard.length = 0;
    changeBoardTask(p.id, t.id, { title: 'Quieter', description: 'More', assignee: '' });
    addBoardComment(p.id, t.id, 'Hello');
    rerankBoardTasks([{ projectId: p.id, id: t.id, status: 'todo', rank: 5 }]);
    await settled();
    expect(types()).toEqual([]);
  });
  it('name the worker that moves its own task, and count its chain; your own move starts over', async () => {
    const p = activeProject();
    const t = addBoardTask(p.id, { title: 'Made', assignee: 'brain' }, 'automation:au1', [], {
      id: 'au1',
      stepId: 'new_task',
      depth: 2,
    });
    editBoardTask(p.id, t.id, (x) => {
      x.work = {
        operationId: 'o',
        conversationId: 'c',
        target: { kind: 'brain', id: 'brain' },
        startedAt: 1,
        state: 'working',
      };
      x.status = 'in_review';
    });
    changeBoardTask(p.id, t.id, { status: 'todo' });
    changeBoardTask(p.id, t.id, { addTags: ['later'] }, undefined, 'agent:x');
    await settled();
    expect(heard.map((h) => [h.e.type, h.e.by, h.e.depth])).toEqual([
      ['task_added', 'automation:au1', 2],
      ['task_moved', 'brain', 2],
      ['task_moved', 'you', 0],
      ['task_tagged', 'agent:x', 0],
    ]);
  });
  it('name the automation that made one, also after it is brought back from a saved copy', () => {
    const p = activeProject();
    const a = automations.save({ name: 'Bug triage' });
    const t = addBoardTask(p.id, { title: 'By rule' }, `automation:${a.id}`, [], {
      id: a.id,
      stepId: 'new_task',
      about: 'bt9',
      runId: 'r',
      depth: 1,
    });
    expect(boardTask(p.id, t.id).creatorName).toBe('Bug triage');
    const back = restoredBoard({
      tasks: [
        { ...t, automation: { ...t.automation, id: '../x' } },
        { ...t, id: 'bt2' },
      ],
    }).tasks;
    expect(back[0].automation).toBeUndefined();
    expect(back[1]).toMatchObject({
      createdBy: `automation:${a.id}`,
      automation: { id: a.id, stepId: 'new_task', about: 'bt9' },
    });
    expect(back[1].automation?.depth).toBeUndefined();
  });
});

describe('whose doing it is', () => {
  it('counts what a run does while it goes, and not what its timers do later', () => {
    const c = running(2);
    causedBy(c, () => {
      expect(depthOf('you', 'x')).toBe(2);
      c.going = false;
      expect(depthOf('you', 'x')).toBe(0);
    });
  });
  it("counts an agent's change to what a run is about, though it comes in on its own", () => {
    const done = workingOn('bt1', 3);
    expect([depthOf('agent:a', 'bt1'), depthOf('agent:a', 'bt2'), depthOf('you', 'bt1')]).toEqual([3, 0, 0]);
    done();
    expect(depthOf('agent:a', 'bt1')).toBe(0);
  });
  it('forgets each run on the same thing as it ends, whichever ends first', () => {
    const depth = () => depthOf('agent:a', 'bt3');
    const first = workingOn('bt3', 1);
    const second = workingOn('bt3', 2);
    const third = workingOn('bt3', 1);
    first();
    expect(depth()).toBe(2);
    second();
    expect(depth()).toBe(1);
    third();
    expect(depth()).toBe(0);
  });
  it('goes on for work that outlives the run that started it, and only until that work is over', async () => {
    const c = running(2);
    let later!: () => void;
    const wait = new Promise<void>((r) => (later = r));
    let after: (() => number) | undefined;
    const work = causedBy(c, () =>
      ledBy(currentCause(), async () => {
        after = AsyncLocalStorage.bind(() => depthOf('you', 'x'));
        await wait;
        return depthOf('you', 'x');
      }),
    );
    c.going = false;
    later();
    expect(await work).toBe(2);
    expect(after!()).toBe(0);
    await causedBy(running(1), () => ledBy(undefined, async () => expect(currentCause()).toBeUndefined()));
  });
  it("is remembered for an agent's run and a team's messages: the longest chain of them", () => {
    causedBy(running(1), () => remember('r1'));
    causedBy(running(3), () => remember('m1'));
    remember('r2');
    expect([causeOf('r1')?.depth, causeOf('r2'), causeOf('r1', 'm1', null)?.depth]).toEqual([1, undefined, 3]);
    forget('r1');
    expect(causeOf('r1')).toBeUndefined();
  });
});

describe('posts and routines', () => {
  it('say when a draft is rejected or fails to go out', async () => {
    const a = await draftPost({ platform: 'telegram', text: 'One\nline', agentName: 'Writer' });
    rejectPost(a.id, 'Too long');
    const b = await draftPost({ platform: 'telegram', text: 'Two' });
    await expect(approvePost(b.id)).rejects.toThrow('Choose the chat');
    await settled();
    expect(types()).toEqual(['post_rejected']);
    expect(heard[0].e).toMatchObject({
      subject: { kind: 'post', id: a.id, title: 'One line' },
      fields: { 'post.reason': 'Too long', 'post.author': 'Writer', 'post.platform': 'telegram' },
    });
  });
  it('say how a routine ended', async () => {
    const agent = newAgent({ name: 'Nobody', engine: 'eve', model: 'missing:model', toolGroups: [] });
    const r = routines.save({
      name: 'Morning',
      text: '@Nobody go',
      enabled: true,
      mentions: [{ kind: 'agent', id: agent.id, name: 'Nobody' }],
    });
    await startRoutine(r.id, { automation: { id: 'au1', runId: 'ar1', depth: 2 } });
    await until(() => heard.length > 0);
    expect(heard[0].e).toMatchObject({ type: 'routine_failed', depth: 2, by: `routine:${r.id}` });
    expect(heard[0].e.fields['routine.error']).toMatch(/^Nobody: /);
  });
});

describe('the log', () => {
  it('keeps the latest 200, with long texts cut, while the engine hears them whole', async () => {
    const p = await createProject({ name: 'Log' });
    await withProject(p, async () => {
      for (let n = 0; n < 205; n++)
        happened({
          type: 'task_added',
          by: 'you',
          depth: 0,
          subject: { kind: 'task', id: `t${n}`, title: '' },
          fields: { 'task.title': 'x'.repeat(3000) },
        });
      expect(recentEvents()).toHaveLength(200);
      expect(recentEvents()[0].subject.id).toBe('t5');
      expect(String(recentEvents()[0].fields['task.title'])).toHaveLength(2001);
      await settled();
      expect(String(heard[0].e.fields['task.title'])).toHaveLength(3000);
    });
  });
});
