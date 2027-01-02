// Automations' rules without a server: what a valid automation is, the builder's edits, what each check answers, the
// test's walk, the canvas layout and the words on the cards.
import { describe, expect, it } from 'vitest';
import { automationGraph } from '../../shared/api/automations.ts';
import {
  ADDABLE_KINDS,
  addStep,
  changeStep,
  changeTrigger,
  newStep,
  outline,
  removeStep,
  starterGraph,
  stepsBefore,
} from '../../shared/automations/graph.ts';
import { graphSummary, stepSubtitle, stepTitle } from '../../shared/automations/describe.ts';
import { layoutGraph } from '../../shared/automations/layout.ts';
import { RECIPES } from '../../shared/automations/recipes.ts';
import { replay } from '../../shared/automations/replay.ts';
import {
  boardAnswer,
  checksHold,
  clauseHolds,
  previewRun,
  triggerMatches,
  webhookField,
} from '../../shared/automations/run.ts';
import { fillText, namesIn, oneLine } from '../../shared/automations/template.ts';
import { validateGraph } from '../../shared/automations/validate.ts';
import type {
  AutomationClause,
  AutomationEvent,
  AutomationGraph,
  AutomationStep,
  AutomationTrigger,
} from '../../shared/types.ts';

/** A task went to In review: a bug is given to the reviewer, whose answer decides; anything else only notifies. */
const review = (): AutomationGraph => ({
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
    {
      id: 'check',
      kind: 'condition.values',
      config: { join: 'all', clauses: [{ field: 'task.tags', op: 'contains', value: 'bug' }] },
    },
    { id: 'ask', kind: 'action.ask', config: { who: 'agent:rev', instruction: 'Review {{task.title}}' } },
    {
      id: 'verdict',
      kind: 'condition.values',
      config: { join: 'any', clauses: [{ field: 'ask.output', op: 'contains', value: 'approved' }] },
    },
    {
      id: 'change',
      kind: 'action.change_task',
      config: { task: 'trigger', status: 'done', addTags: [], removeTags: [], comment: '{{ask.output}}' },
    },
    { id: 'notify', kind: 'action.notify', config: { text: '{{event.summary}}' } },
  ],
  edges: [
    { from: 'trigger', to: 'check' },
    { from: 'check', to: 'ask', branch: 'yes' },
    { from: 'check', to: 'notify', branch: 'no' },
    { from: 'ask', to: 'verdict' },
    { from: 'verdict', to: 'change', branch: 'yes' },
  ],
});
const moved = (fields: AutomationEvent['fields'] = {}): AutomationEvent => ({
  id: 'e1',
  type: 'task_moved',
  at: 1,
  by: 'you',
  depth: 0,
  subject: { kind: 'task', id: 'bt1', title: '#1 Fix login' },
  fields: { 'task.title': 'Fix login', 'task.status': 'in_review', 'task.tags': ['Bug'], ...fields },
});
const messages = (g: AutomationGraph, context = {}) => validateGraph(g, context).map((p) => p.message);
const edit = (g: AutomationGraph, id: string, config: object): AutomationGraph =>
  changeStep(g, {
    ...g.steps.find((s) => s.id === id)!,
    config: { ...g.steps.find((s) => s.id === id)!.config, ...config },
  } as AutomationStep);

describe('validateGraph()', () => {
  it('takes a whole automation, and the schema keeps it as it is', () => {
    expect(validateGraph(review(), { agents: new Set(['rev']) })).toEqual([]);
    expect(automationGraph.parse(review())).toEqual(review());
  });
  it('needs one trigger and something to do', () => {
    expect(messages(starterGraph())).toEqual(['Add something for it to do']);
    const g = review();
    expect(messages({ ...g, steps: [...g.steps, { id: 't2', kind: 'trigger.manual', config: {} }] })).toContain(
      'An automation starts with exactly one trigger',
    );
  });
  it('is a tree: one way into each step, Yes and No only after a question, no loops or loose steps', () => {
    const g = review();
    expect(messages({ ...g, edges: [...g.edges, { from: 'ask', to: 'notify' }] })).toEqual([
      'Only one step can follow this one',
      'A step can follow only one other step',
    ]);
    expect(messages({ ...g, edges: g.edges.map((e) => (e.to === 'ask' ? { from: 'check', to: 'ask' } : e)) })).toEqual([
      'What follows a question goes under Yes or No',
    ]);
    expect(messages({ ...g, edges: g.edges.filter((e) => e.to !== 'notify') })).toEqual(['Nothing leads to this step']);
    expect(messages({ ...g, edges: [...g.edges, { from: 'change', to: 'trigger' }] })).toEqual([
      'Nothing can come before the trigger',
    ]);
    expect(messages({ ...g, edges: [...g.edges, { from: 'change', to: 'nowhere' }] })[0]).toMatch(/isn't there/);
  });
  it('knows which names a step can use: its trigger, and only the steps before it', () => {
    const g = review();
    expect(messages(edit(g, 'notify', { text: '{{ask.output}}' }))).toEqual([
      "{{ask.output}} isn't the result of an earlier step",
    ]);
    expect(messages(edit(g, 'notify', { text: '{{task.nope}} {{webhook.body.x}}' }))).toEqual([
      'There is nothing called {{task.nope}} here',
      '{{webhook.body.x}} is only there when a webhook starts it',
    ]);
    // "came from" is only there for a move
    const added = edit(edit(g, 'trigger', { events: ['task_added'], only: { join: 'all', clauses: [] } }), 'check', {
      clauses: [{ field: 'task.from', op: 'is', value: 'todo' }],
    });
    expect(messages(added)).toEqual(['"Column it came from" isn\'t part of what starts this']);
  });
  it('checks what is compared', () => {
    const check = (c: AutomationClause) => messages(edit(review(), 'check', { clauses: [c] }));
    expect(check({ field: 'task.status', op: 'is', value: 'shipped' })).toEqual([
      '"shipped" isn\'t a choice for "Task column"',
    ]);
    expect(check({ field: 'task.status', op: 'contains', value: 'done' })).toEqual([
      '"Task column" can\'t be compared that way',
    ]);
    expect(check({ field: 'task.title', op: 'contains', value: ' ' })).toEqual([
      'Say what "Task title" is compared with',
    ]);
    expect(check({ field: 'task.assignee', op: 'empty' })).toEqual([]);
    expect(check({ field: '', op: 'is' })).toEqual(['Choose what to check']);
  });
  it('says who and what is gone, when it knows who is here', () => {
    const none = { agents: new Set<string>(), teams: new Set<string>(), routines: new Set<string>() };
    expect(messages(review(), none)).toEqual(["That agent isn't here any more"]);
    const g = addStep(review(), 'notify', 'action.routine').graph;
    expect(messages(edit(g, 'run_routine', { routineId: 'r1' }), { routines: new Set() })).toEqual([
      "That routine isn't here any more",
    ]);
  });
  it("changes only a task there is: the trigger's, or one an earlier step made", () => {
    const g = changeTrigger(review(), 'trigger.manual');
    const text = messages(
      edit(edit(g, 'check', { clauses: [{ field: 'input', op: 'exists' }] }), 'ask', { instruction: 'Go' }),
    );
    expect(text).toContain("What starts this isn't about a task: choose one an earlier step made");
    let made = addStep(starterGraph('trigger.manual'), 'trigger', 'action.create_task').graph;
    made = addStep(made, 'new_task', 'action.change_task').graph;
    expect(messages(edit(made, 'change', { status: 'blocked' }))).toEqual([]);
    expect(messages(made)).toEqual(['Choose what changes']);
  });
  it('a webhook gives any part of what it sent, compared as text or a number', () => {
    let g = addStep(starterGraph('trigger.webhook'), 'trigger', 'condition.values').graph;
    g = addStep(g, 'check', 'action.notify', 'yes').graph;
    g = edit(g, 'check', { clauses: [{ field: 'webhook.body.data.amount', op: 'over', value: '100' }] });
    expect(messages(g)).toEqual([]);
    expect(
      messages(edit(g, 'check', { clauses: [{ field: 'webhook.body.data.amount', op: 'over', value: 'lots' }] })),
    ).toEqual(['"data.amount" is compared with a number']);
  });
});

describe('the builder', () => {
  it('starts every kind of step so that the schema takes it', () => {
    for (const kind of ADDABLE_KINDS) {
      const g = starterGraph();
      const r = automationGraph.safeParse({ ...g, steps: [...g.steps, newStep(g, kind)] });
      expect([kind, r.error?.issues[0]?.message]).toEqual([kind, undefined]);
    }
  });
  it('adds after a step, and puts a new one in between', () => {
    let g = addStep(starterGraph(), 'trigger', 'action.notify').graph;
    g = addStep(g, 'trigger', 'condition.values').graph;
    expect(g.edges).toEqual([
      { from: 'trigger', to: 'check' },
      { from: 'check', to: 'notify', branch: 'yes' },
    ]);
    expect(addStep(g, 'check', 'action.notify', 'no').id).toBe('notify_2');
  });
  it('deletes an action and closes the gap; a question goes with both branches; the trigger stays', () => {
    const g = review();
    expect(removeStep(g, 'trigger')).toBe(g);
    expect(outline(removeStep(g, 'ask')).map((x) => [x.step.id, x.branch])).toEqual([
      ['trigger', undefined],
      ['check', undefined],
      ['verdict', 'yes'],
      ['change', 'yes'],
      ['notify', 'no'],
    ]);
    expect(removeStep(g, 'check').steps.map((s) => s.id)).toEqual(['trigger']);
  });
  it('lists the steps before one, nearest first', () => {
    expect(stepsBefore(review(), 'change').map((s) => s.id)).toEqual(['verdict', 'ask', 'check', 'trigger']);
  });
});

describe('checks', () => {
  it('compare words without case, tags whole, and numbers as numbers', () => {
    const holds = (op: AutomationClause['op'], v: AutomationEvent['fields'][string], value = '') =>
      clauseHolds({ field: 'x', op, value }, v);
    expect(holds('is', 'Done ', 'done')).toBe(true);
    expect(holds('contains', 'Fix the LOGIN page', 'login')).toBe(true);
    expect(holds('contains', ['debugging'], 'bug')).toBe(false);
    expect(holds('contains', ['Bug'], 'bug')).toBe(true);
    expect(holds('not_contains', [], 'bug')).toBe(true);
    // a tag as the board shows it, with its emoji, is the same tag
    expect([holds('contains', ['Bug'], '🐛 Bug'), holds('not_contains', ['Bug'], '🐛 bug')]).toEqual([true, false]);
    expect(holds('starts_with', '**Approved**: well done', 'APPROVED')).toBe(true);
    expect(holds('starts_with', "CHANGES: this can't be approved yet", 'APPROVED')).toBe(false);
    expect([holds('starts_with', '#12 Fix', '#12'), holds('starts_with', '', 'x')]).toEqual([true, false]);
    expect(holds('over', '120.5', '100')).toBe(true);
    expect(holds('over', null, '-5')).toBe(false);
    expect(holds('under', 'abc', '5')).toBe(false);
    expect([holds('empty', null), holds('exists', false), holds('exists', [])]).toEqual([true, true, false]);
  });
  it('match an event only when its checks hold', () => {
    const t = review().steps[0] as AutomationTrigger;
    expect(triggerMatches(t, moved())).toBe(true);
    expect(triggerMatches(t, moved({ 'task.status': 'done' }))).toBe(false);
    expect(triggerMatches(t, { ...moved(), type: 'task_added' })).toBe(false);
    expect(triggerMatches({ id: 't', kind: 'trigger.manual', config: {} }, moved())).toBe(false);
  });
  it('read one part of what a webhook sent, own fields only', () => {
    const body = { issue: { title: 'Crash', labels: [{ name: 'bug' }] } };
    expect(webhookField(body, 'webhook.body.issue.title')).toBe('Crash');
    expect(webhookField(body, 'webhook.body.issue.labels.0.name')).toBe('bug');
    expect(webhookField(body, 'webhook.body.issue.labels')).toBe('[{"name":"bug"}]');
    expect(webhookField(body, 'webhook.body.constructor.name')).toBeUndefined();
    // a form with only a payload: its parts by either name
    expect(webhookField({ payload: body }, 'webhook.body.issue.title')).toBe('Crash');
    expect(webhookField({ payload: body }, 'webhook.body.payload.issue.title')).toBe('Crash');
    expect(webhookField({ payload: body, other: 1 }, 'webhook.body.issue.title')).toBeUndefined();
  });
  it('count the board: open tasks unless columns are chosen, and its own only', () => {
    const c = { has: false, atLeast: 1, statuses: [], assignee: '', tag: '', from: 'this_automation' as const };
    const tasks = [
      { status: 'done' as const, assignee: '', tags: [], automationId: 'au1' },
      { status: 'todo' as const, assignee: 'you', tags: ['Bug'] },
    ];
    expect(boardAnswer(c, tasks, 'au1')).toEqual({ count: 0, answer: true });
    expect(boardAnswer({ ...c, from: 'anywhere', has: true, tag: 'bug' }, tasks, 'au1')).toEqual({
      count: 1,
      answer: true,
    });
    expect(boardAnswer({ ...c, statuses: ['done'] }, tasks, 'au1')).toEqual({ count: 1, answer: false });
    // the number set before "there aren't any" doesn't count, and a tag is found with its emoji
    const any = { ...c, from: 'anywhere' as const, tag: '🐛 Bug' };
    expect(boardAnswer({ ...any, atLeast: 5 }, tasks, 'au1')).toEqual({ count: 1, answer: false });
    expect(boardAnswer({ ...any, atLeast: 5, has: true }, tasks, 'au1')).toEqual({ count: 1, answer: false });
  });
});

describe('previewRun()', () => {
  it('follows what it can know, and says what depends on an answer', () => {
    const p = previewRun(review(), moved(), {});
    expect(Object.fromEntries(Object.entries(p.steps).map(([id, s]) => [id, s.status]))).toEqual({
      trigger: 'starts',
      check: 'yes',
      ask: 'would',
      verdict: 'depends',
      change: 'maybe',
      notify: 'skipped',
    });
    expect(p.actions.map((a) => [a.stepId, a.maybe])).toEqual([
      ['ask', false],
      ['change', true],
    ]);
  });
  it('does nothing for an event that would not start it', () => {
    const p = previewRun(review(), moved({ 'task.status': 'todo' }), {});
    expect([p.starts, p.actions, p.steps.ask.status]).toEqual([false, [], 'skipped']);
    expect(p.steps.trigger.note).toBe("This wouldn't start it. Task column: To do");
  });
  it('writes the texts out, with a place for answers nobody gave yet', () => {
    const g = review();
    for (const s of g.steps) if (s.kind === 'action.change_task') s.config.comment = '';
    const { graph, id } = addStep(g, 'change', 'action.notify');
    for (const s of graph.steps)
      if (s.id === id && s.kind === 'action.notify') s.config.text = '{{task.title}}: {{ask.output}}';
    const p = previewRun(graph, moved(), { names: new Map([['agent:rev', 'Reviewer']]) });
    expect(p.steps.ask.note).toBe('Reviewer: Review Fix login');
    expect(p.steps[id].note).toBe('Fix login: [its answer]');
  });
  it('says when the task it made before is still open', () => {
    const { graph, id } = addStep(starterGraph('trigger.manual'), 'trigger', 'action.create_task');
    const mine = { status: 'todo' as const, assignee: '', tags: [], automationId: 'au1', stepId: id };
    const note = (tasks: object[]) =>
      previewRun(graph, null, { automationId: 'au1', tasks: tasks as (typeof mine)[] }).steps[id].note;
    expect(note([mine])).toMatch(/still open/);
    expect(note([{ ...mine, status: 'done' }])).not.toMatch(/still open/);
    expect(note([{ ...mine, about: 't9' }])).not.toMatch(/still open/);
  });
});

describe('replay()', () => {
  const a = { id: 'au1', name: 'Reviews', graph: review(), cooldownMinutes: 5, perDay: 50 };
  const at = (minutes: number, id: string, fields = {}, more: Partial<AutomationEvent> = {}): AutomationEvent => ({
    ...moved(fields),
    id: `e${minutes}-${id}`,
    at: 1_800_000_000_000 + minutes * 60_000,
    subject: { kind: 'task', id, title: id },
    ...more,
  });
  it('counts what would have started, what the checks turned down and what its limits held back', () => {
    const r = replay(a, [
      at(0, 't1'),
      at(2, 't1'), // too soon
      at(3, 't2', { 'task.status': 'todo' }),
      at(6, 't1'),
      at(7, 't3', {}, { depth: 3 }), // three automations led to it
      at(8, 't4', {}, { type: 'task_added' }), // it doesn't listen for this
    ]);
    expect(r).toMatchObject({ since: 1_800_000_000_000, events: 5, turnedDown: 1, heldBack: 2 });
    expect(r.starts.map((s) => [s.eventId, s.would, s.maybe])).toEqual([
      ['e6-t1', 1, 1],
      ['e0-t1', 1, 1],
    ]);
    expect(r.actions).toEqual({ ask: { would: 2, maybe: 0 }, change: { would: 0, maybe: 2 } });
  });
  it('keeps to its limit a day', () => {
    const r = replay({ ...a, perDay: 1 }, [at(0, 't1'), at(60, 't2'), at(25 * 60, 't3')]);
    expect([r.starts.length, r.heldBack]).toEqual([2, 1]);
    expect(replay(a, [])).toMatchObject({ since: null, events: 0, starts: [] });
  });
});

describe('recipes', () => {
  it('are complete but for who does the work, which the card says to choose', () => {
    expect(new Set(RECIPES.map((r) => r.id)).size).toBe(RECIPES.length);
    for (const r of RECIPES) {
      expect(automationGraph.parse(r.graph), r.id).toEqual(r.graph);
      const left = validateGraph(r.graph).map((p) => p.message);
      expect(
        left.filter((m) => !/^Choose/.test(m)),
        r.id,
      ).toEqual([]);
      if (left.length) expect(r.setup, r.id).toMatch(/^Choose/);
    }
  });
});

describe('the review recipe', () => {
  it('sends a task back when the reviewer only mentions approving it', () => {
    const g = RECIPES.find((r) => r.id === 'review')!.graph;
    const check = g.steps.find((s) => s.id === 'check')!;
    const passes = (answer: string) =>
      check.kind === 'condition.values' && checksHold(check.config, { 'ask.output': answer });
    expect(passes('APPROVED\nNo changes needed.')).toBe(true);
    expect(passes("CHANGES: this can't be approved until the tests pass.")).toBe(false);
  });
});

describe('tags', () => {
  it('the board would refuse are said before it runs', () => {
    const wrong = (tags: string[], addTags: string[] = ['ok']) => {
      const make = { title: 'T', description: '', status: 'todo', priority: 'normal', assignee: '', tags };
      return validateGraph({
        schema: 1,
        steps: [
          { id: 'trigger', kind: 'trigger.manual', config: {} },
          { id: 'make', kind: 'action.create_task', config: { ...make, onlyOneOpen: false } },
          { id: 'tag', kind: 'action.change_task', config: { task: 'make', addTags, removeTags: [], comment: '' } },
        ] as AutomationStep[],
        edges: [
          { from: 'trigger', to: 'make' },
          { from: 'make', to: 'tag' },
        ],
      }).map((p) => [p.stepId, p.message]);
    };
    expect(wrong(['🐛 Bug', 'x'.repeat(32)])).toEqual([]);
    expect(wrong(['x'.repeat(33)], ['a, b'])).toEqual([
      ['make', "A tag's name can be up to 32 characters"],
      ['tag', "A tag's name can't have a comma"],
    ]);
    expect(wrong(Array.from({ length: 11 }, (_, n) => `t${n}`))).toEqual([['make', 'A task can have up to 10 tags']]);
  });
});

describe('texts', () => {
  it('fill in names and tidy only around an empty one', () => {
    const v = { 'task.title': 'Fix login', 'task.tags': ['a', 'b'], 'post.url': '' };
    expect(fillText('Look at {{task.title}} ({{post.url}}), tags {{ task.tags }}.', v)).toBe(
      'Look at Fix login, tags a, b.',
    );
    expect(fillText('  code:\n    two  spaces {{task.title}}', v)).toBe('code:\n    two  spaces Fix login');
    expect(fillText('{{webhook.body}}', v, () => '[below]')).toBe('[below]');
    expect(namesIn('{{a.b}} {{a.b}} {{c}}')).toEqual(['a.b', 'c']);
    expect(oneLine('a\n\n b\u0007c')).toBe('a b c');
  });
  it('title and sum up a step', () => {
    const g = review();
    const names = new Map([['agent:rev', 'Reviewer']]);
    expect(stepTitle(g.steps[0])).toBe('Task moved');
    expect(stepSubtitle(g.steps[0])).toBe('Only if Task column is In review');
    expect(stepSubtitle(g.steps[2], names)).toBe('Reviewer: Review {{task.title}}');
    expect(stepSubtitle(g.steps[3])).toBe("An earlier step's answer contains approved");
    expect(stepTitle({ ...g.steps[2], label: ' Review it ' })).toBe('Review it');
    expect(graphSummary(g)).toBe('Task moved → 2 questions → Ask an agent or team and 2 more');
  });
});

describe('layoutGraph()', () => {
  it('puts steps left to right without overlaps, with a place for each next step', () => {
    const l = layoutGraph(review());
    const at = (id: string) => l.items.find((i) => i.id === id)!;
    expect(at('check').x).toBeGreaterThan(at('trigger').x);
    expect(at('ask').y).toBeLessThan(at('notify').y);
    expect(
      l.items
        .filter((i) => i.type === 'slot')
        .map((i) => i.id)
        .sort(),
    ).toEqual(['slot:change', 'slot:notify', 'slot:verdict:no']);
    for (const a of l.items)
      for (const b of l.items)
        if (a !== b)
          expect(a.x + a.width <= b.x || b.x + b.width <= a.x || a.y + a.height <= b.y || b.y + b.height <= a.y).toBe(
            true,
          );
    expect(layoutGraph(review(), { slots: false }).items.every((i) => i.type === 'step')).toBe(true);
  });
  it('still shows steps nothing leads to, and does not hang on a loop', () => {
    const g = review();
    expect(layoutGraph({ ...g, edges: [] }).items.filter((i) => i.type === 'step')).toHaveLength(6);
    expect(layoutGraph({ ...g, edges: [...g.edges, { from: 'change', to: 'check' }] }).items.length).toBeGreaterThan(5);
  });
});
