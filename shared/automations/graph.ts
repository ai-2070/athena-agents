// An automation's steps as a tree: finding them, and the builder's edits (add, change and delete a step). Every edit
// gives back a new graph; validate.ts checks the result.
import type {
  Automation,
  AutomationAction,
  AutomationChecks,
  AutomationCondition,
  AutomationGraph,
  AutomationStep,
  AutomationTrigger,
  Schedule,
} from '../types.ts';

export const MAX_STEPS = 30;

export type StepKind = AutomationStep['kind'];
export type TriggerKind = AutomationTrigger['kind'];
export type AddableKind = Exclude<StepKind, TriggerKind>;
export type Branch = 'yes' | 'no';

export const isTrigger = (s: AutomationStep): s is AutomationTrigger => s.kind.startsWith('trigger.');
export const isCondition = (s: AutomationStep): s is AutomationCondition => s.kind.startsWith('condition.');
export const isAction = (s: AutomationStep): s is AutomationAction => s.kind.startsWith('action.');

export const triggerOf = (g: AutomationGraph): AutomationTrigger | undefined => g.steps.find(isTrigger);

export const ADDABLE: Record<AddableKind, { label: string; hint: string; id: string }> = {
  'condition.values': { label: 'Check a value', hint: "The task's column, a tag, an earlier answer…", id: 'check' },
  'condition.tasks': { label: 'Check the board', hint: 'Are there open tasks like this?', id: 'board' },
  'condition.ask': { label: 'Ask yes or no', hint: 'An agent reads it and decides', id: 'decide' },
  'action.ask': { label: 'Ask an agent or team', hint: 'They do the work; later steps can use the answer', id: 'ask' },
  'action.create_task': { label: 'Create a task', hint: 'On the Tasks board, for you or an agent', id: 'new_task' },
  'action.change_task': { label: 'Change a task', hint: 'Move it, tag it, hand it on or comment', id: 'change' },
  'action.routine': { label: 'Run a routine', hint: 'Starts it and goes on', id: 'run_routine' },
  'action.approval': { label: 'Wait for my OK', hint: 'You read it, change it, and let it go on', id: 'approval' },
  'action.draft': { label: 'Draft a post', hint: 'Waits in the Outbox until you approve it', id: 'draft' },
  'action.notify': { label: 'Notify me', hint: 'A message in the dashboard', id: 'notify' },
};
export const ADDABLE_KINDS = Object.keys(ADDABLE) as AddableKind[];

/** An automation as the scheduler checks it, beside routines and teams. */
export const scheduleOf = (a: Automation): { schedule?: Schedule; enabled: boolean; lastScheduledAt?: number } => {
  const t = triggerOf(a.graph);
  return {
    enabled: a.enabled,
    ...(t?.kind === 'trigger.schedule' ? { schedule: t.config.schedule } : {}),
    ...(a.lastScheduledAt ? { lastScheduledAt: a.lastScheduledAt } : {}),
  };
};

export const noChecks = (): AutomationChecks => ({ join: 'all', clauses: [] });

/** An unused id: "ask", then "ask_2", "ask_3"… */
export function newStepId(g: AutomationGraph, kind: AddableKind): string {
  const taken = new Set(g.steps.map((s) => s.id));
  const { id } = ADDABLE[kind];
  if (!taken.has(id)) return id;
  for (let n = 2; ; n++) if (!taken.has(`${id}_${n}`)) return `${id}_${n}`;
}

/** A trigger of this kind, as the builder starts it. */
export function newTrigger(kind: TriggerKind, id = 'trigger'): AutomationTrigger {
  switch (kind) {
    case 'trigger.event':
      return { id, kind, config: { events: ['task_added'], only: noChecks() } };
    case 'trigger.schedule':
      return { id, kind, config: { schedule: { type: 'daily', times: ['09:00'] } } };
    case 'trigger.webhook':
      return { id, kind, config: { only: noChecks() } };
    case 'trigger.manual':
      return { id, kind, config: {} };
  }
}

/** The names this trigger gives: a new step's first text uses one that means something. */
function subject(g: AutomationGraph): string {
  const t = triggerOf(g);
  if (t?.kind === 'trigger.event') return '{{event.summary}}';
  if (t?.kind === 'trigger.webhook') return '{{webhook.event}}';
  return '{{input}}';
}

/** A new step with settings that make sense where it is added. */
export function newStep(g: AutomationGraph, kind: AddableKind): AutomationStep {
  const id = newStepId(g, kind);
  const t = triggerOf(g);
  const aboutTask = t?.kind === 'trigger.event' && t.config.events.every((e) => e.startsWith('task_'));
  switch (kind) {
    case 'condition.values':
      return {
        id,
        kind,
        config: { join: 'all', clauses: [{ field: aboutTask ? 'task.title' : '', op: 'contains', value: '' }] },
      };
    case 'condition.tasks':
      return {
        id,
        kind,
        config: { has: false, atLeast: 1, statuses: [], assignee: '', tag: '', from: 'this_automation' },
      };
    case 'condition.ask':
      return { id, kind, config: { agentId: '', question: '' } };
    case 'action.ask':
      return { id, kind, config: { who: '', instruction: '' } };
    case 'action.create_task':
      return {
        id,
        kind,
        config: {
          title: `Look into: ${subject(g)}`,
          description: '',
          status: 'todo',
          priority: 'normal',
          assignee: '',
          tags: [],
          onlyOneOpen: true,
        },
      };
    case 'action.change_task':
      return {
        id,
        kind,
        config: {
          task: aboutTask ? 'trigger' : g.steps.findLast((s) => s.kind === 'action.create_task')?.id || 'trigger',
          addTags: [],
          removeTags: [],
          comment: '',
        },
      };
    case 'action.routine':
      return { id, kind, config: { routineId: '', input: '' } };
    case 'action.approval':
      return { id, kind, config: { message: subject(g) } };
    case 'action.draft':
      return { id, kind, config: { platform: 'x', account: '', text: '' } };
    case 'action.notify':
      return { id, kind, config: { text: subject(g) } };
  }
}

/** What a new automation starts from: a trigger and nothing after it. */
export const starterGraph = (kind: TriggerKind = 'trigger.event'): AutomationGraph => ({
  schema: 1,
  steps: [newTrigger(kind)],
  edges: [],
});

/** Adds a step after `parentId` (on `branch` for a condition). Given one there already, that one follows the new step
 *  (on Yes, when the new step is a condition). */
export function addStep(
  g: AutomationGraph,
  parentId: string,
  kind: AddableKind,
  branch?: Branch,
): { graph: AutomationGraph; id: string } {
  const step = newStep(g, kind);
  const next = g.edges.find((e) => e.from === parentId && e.branch === branch);
  return {
    id: step.id,
    graph: {
      ...g,
      steps: [...g.steps, step],
      edges: [
        ...g.edges.filter((e) => e !== next),
        { from: parentId, to: step.id, ...(branch ? { branch } : {}) },
        ...(next ? [{ from: step.id, to: next.to, ...(isCondition(step) ? { branch: 'yes' as const } : {}) }] : []),
      ],
    },
  };
}

export const changeStep = (g: AutomationGraph, step: AutomationStep): AutomationGraph => ({
  ...g,
  steps: g.steps.map((s) => (s.id === step.id ? step : s)),
});

/** Another kind of trigger in its place; what follows stays. */
export function changeTrigger(g: AutomationGraph, kind: TriggerKind): AutomationGraph {
  const old = triggerOf(g);
  return old && old.kind !== kind ? changeStep(g, newTrigger(kind, old.id)) : g;
}

/** A step and everything after it. */
export function stepsFrom(g: AutomationGraph, id: string): string[] {
  const out: string[] = [];
  const queue = [id];
  for (let next = queue.shift(); next !== undefined; next = queue.shift()) {
    if (out.includes(next)) continue;
    out.push(next);
    for (const e of g.edges) if (e.from === next) queue.push(e.to);
  }
  return out;
}

/** The steps before this one, nearest first: whose results it can use. */
export function stepsBefore(g: AutomationGraph, id: string): AutomationStep[] {
  const out: AutomationStep[] = [];
  const seen = new Set([id]);
  for (let at = id; ;) {
    const from = g.edges.find((e) => e.to === at)?.from;
    const step = from === undefined ? undefined : g.steps.find((s) => s.id === from);
    if (!step || seen.has(step.id)) return out;
    seen.add(step.id);
    out.push(step);
    at = step.id;
  }
}

/** Deletes a step. After an action the next step moves up into its place; a condition goes with both its branches.
 *  The trigger stays: an automation always has one. */
export function removeStep(g: AutomationGraph, id: string): AutomationGraph {
  const step = g.steps.find((s) => s.id === id);
  if (!step || isTrigger(step)) return g;
  if (isAction(step)) {
    const into = g.edges.find((e) => e.to === id);
    const out = g.edges.find((e) => e.from === id);
    return {
      ...g,
      steps: g.steps.filter((s) => s !== step),
      edges: g.edges.flatMap((e) => (e === out ? [] : e === into ? (out ? [{ ...e, to: out.to }] : []) : [e])),
    };
  }
  const gone = new Set(stepsFrom(g, id));
  return {
    ...g,
    steps: g.steps.filter((s) => !gone.has(s.id)),
    edges: g.edges.filter((e) => !gone.has(e.from) && !gone.has(e.to)),
  };
}

export interface OutlineItem {
  step: AutomationStep;
  /** How many conditions it is under. */
  depth: number;
  /** The branch it is the first step of. */
  branch?: Branch;
}
/** The steps in the order they run, Yes before No; steps nothing leads to come last. */
export function outline(g: AutomationGraph): OutlineItem[] {
  const byId = new Map(g.steps.map((s) => [s.id, s]));
  const out: OutlineItem[] = [];
  const seen = new Set<string>();
  const visit = (id: string, depth: number, branch?: Branch) => {
    const step = byId.get(id);
    if (!step || seen.has(id)) return;
    seen.add(id);
    out.push({ step, depth, ...(branch ? { branch } : {}) });
    const next = g.edges
      .filter((e) => e.from === id)
      .sort((a, b) => Number(a.branch === 'no') - Number(b.branch === 'no'));
    for (const e of next) visit(e.to, depth + (isCondition(step) ? 1 : 0), e.branch);
  };
  const root = triggerOf(g);
  if (root) visit(root.id, 0);
  for (const s of g.steps) visit(s.id, 0);
  return out;
}
