// Checks an automation beyond the shape of its settings (the zod schema in shared/api/automations.ts): one trigger, a
// tree below it, an action to do, and everything a step names really there. The builder runs it on every edit and the
// server again before it saves, switches on or runs one.
import {
  COMMON,
  FIELDS,
  TEXT_ONLY,
  WEBHOOK_FIELDS,
  EVENTS,
  fieldInfo,
  fieldsOf,
  isWebhookName,
  isWebhookPath,
  needsValue,
  opsFor,
} from './events.ts';
import { MAX_STEPS, isAction, isCondition, isTrigger, stepsBefore, triggerOf } from './graph.ts';
import { namesIn } from './template.ts';
import { TAGS_PER_TASK, splitTag, tagKey, tagNameProblem } from '../boardtags.ts';
import type { AutomationChecks, AutomationClause, AutomationEdge, AutomationGraph, AutomationStep } from '../types.ts';

export interface AutomationProblem {
  /** The step it is about (left out: the whole automation). */
  stepId?: string;
  message: string;
}

/** Who and what the project has. A list left out isn't checked. */
export interface AutomationContext {
  agents?: ReadonlySet<string>;
  teams?: ReadonlySet<string>;
  routines?: ReadonlySet<string>;
}

export const STEP_ID = /^[a-z][a-z0-9_]{0,39}$/;
/** Ids that would read like an event's own names in a text. */
const RESERVED = new Set(['task', 'post', 'routine', 'webhook', 'automation', 'event', 'input', 'date']);

/** The steps whose result later steps can use as `{{id.output}}`. */
export const givesOutput = (s: AutomationStep): boolean => isAction(s) || s.kind === 'condition.ask';

/** Every name a step's texts and checks can use: its trigger's, and the results of the steps before it. */
export function namesFor(g: AutomationGraph, stepId: string): { fields: string[]; texts: string[]; webhook: boolean } {
  const t = triggerOf(g);
  const events = t?.kind === 'trigger.event' ? t.config.events : [];
  const webhook = t?.kind === 'trigger.webhook';
  const outputs = stepsBefore(g, stepId)
    .filter(givesOutput)
    .map((s) => `${s.id}.output`);
  const fields = [...fieldsOf(events), ...(webhook ? Object.keys(WEBHOOK_FIELDS) : []), ...outputs];
  const groups = new Set(events.map((e) => EVENTS[e].group));
  const only = groups.size === 1 ? [...groups][0] : null;
  return {
    fields,
    texts: [
      ...Object.keys(COMMON),
      ...fields,
      ...Object.keys(TEXT_ONLY).filter((name) => TEXT_ONLY[name].group === only),
    ],
    webhook,
  };
}

const TEXTS: { [K in AutomationStep['kind']]?: (s: Extract<AutomationStep, { kind: K }>) => string[] } = {
  'condition.ask': (s) => [s.config.question],
  'action.create_task': (s) => [s.config.title, s.config.description],
  'action.change_task': (s) => [s.config.comment],
  'action.ask': (s) => [s.config.instruction],
  'action.routine': (s) => [s.config.input],
  'action.approval': (s) => [s.config.message],
  'action.draft': (s) => [s.config.text],
  'action.notify': (s) => [s.config.text],
};
/** The texts of a step that can name things. */
export const textsOf = (s: AutomationStep): string[] =>
  (TEXTS[s.kind] as ((x: AutomationStep) => string[]) | undefined)?.(s) || [];

function clauseProblem(c: AutomationClause, known: ReadonlySet<string>, webhook: boolean): string | null {
  if (!c.field) return 'Choose what to check';
  if (!known.has(c.field) && !(webhook && isWebhookPath(c.field))) {
    if (Object.hasOwn(FIELDS, c.field)) return `"${FIELDS[c.field].label}" isn't part of what starts this`;
    return c.field.endsWith('.output')
      ? `"${c.field}" isn't the result of an earlier step`
      : `There is nothing called "${c.field}" to check`;
  }
  const info = fieldInfo(c.field);
  if (!opsFor(c.field).includes(c.op)) return `"${info.label}" can't be compared that way`;
  if (!needsValue(c.op)) return null;
  const value = c.value?.trim() || '';
  if (!value) return `Say what "${info.label}" is compared with`;
  if (info.options && !Object.hasOwn(info.options, value)) return `"${value}" isn't a choice for "${info.label}"`;
  if ((c.op === 'over' || c.op === 'under') && !Number.isFinite(Number(value)))
    return `"${info.label}" is compared with a number`;
  return null;
}

export function validateGraph(g: AutomationGraph, context: AutomationContext = {}): AutomationProblem[] {
  const out: AutomationProblem[] = [];
  const add = (stepId: string | undefined, message: string) => out.push(stepId ? { stepId, message } : { message });
  const byId = new Map<string, AutomationStep>();
  for (const s of g.steps) {
    if (byId.has(s.id)) add(s.id, 'Two steps have the same id');
    if (!STEP_ID.test(s.id) || RESERVED.has(s.id)) add(s.id, `"${s.id}" can't be a step's id`);
    byId.set(s.id, s);
  }
  if (g.steps.length > MAX_STEPS) add(undefined, `An automation has at most ${MAX_STEPS} steps`);

  // the shape: one trigger, and a tree below it
  const triggers = g.steps.filter(isTrigger);
  if (triggers.length !== 1) add(undefined, 'An automation starts with exactly one trigger');
  const into = new Map<string, AutomationEdge[]>();
  const from = new Map<string, AutomationEdge[]>();
  for (const e of g.edges) {
    if (!byId.has(e.from) || !byId.has(e.to)) {
      add(undefined, `A line leads to a step that isn't there: ${e.from} → ${e.to}`);
      continue;
    }
    into.set(e.to, [...(into.get(e.to) || []), e]);
    from.set(e.from, [...(from.get(e.from) || []), e]);
  }
  const reached = new Set<string>();
  const queue = triggers.slice(0, 1).map((t) => t.id);
  for (let id = queue.shift(); id !== undefined; id = queue.shift()) {
    if (reached.has(id)) continue;
    reached.add(id);
    for (const e of from.get(id) || []) queue.push(e.to);
  }
  for (const s of g.steps) {
    const before = into.get(s.id)?.length || 0;
    const after = from.get(s.id) || [];
    if (isTrigger(s)) {
      if (before) add(s.id, 'Nothing can come before the trigger');
    } else if (before > 1) add(s.id, 'A step can follow only one other step');
    else if (triggers.length && !reached.has(s.id)) add(s.id, 'Nothing leads to this step');
    if (isCondition(s)) {
      if (after.some((e) => !e.branch)) add(s.id, 'What follows a question goes under Yes or No');
      for (const b of ['yes', 'no'] as const)
        if (after.filter((e) => e.branch === b).length > 1)
          add(s.id, `Only one step can follow ${b === 'yes' ? 'Yes' : 'No'}`);
    } else {
      if (after.length > 1) add(s.id, 'Only one step can follow this one');
      if (after.some((e) => e.branch)) add(s.id, 'Only a question has Yes and No');
    }
  }
  if (!g.steps.some((s) => isAction(s) && reached.has(s.id))) add(undefined, 'Add something for it to do');

  // what each step names
  const worker = (ref: string): string | null => {
    const id = ref.slice(ref.indexOf(':') + 1);
    if (ref.startsWith('agent:'))
      return context.agents && !context.agents.has(id) ? "That agent isn't here any more" : null;
    if (ref.startsWith('team:'))
      return context.teams && !context.teams.has(id) ? "That team isn't here any more" : null;
    return null;
  };
  const checks = (s: AutomationStep, c: AutomationChecks, known: ReadonlySet<string>, webhook: boolean) => {
    for (const clause of c.clauses) {
      const wrong = clauseProblem(clause, known, webhook);
      if (wrong) add(s.id, wrong);
      else if (fieldInfo(clause.field).type === 'who' && clause.value) {
        const gone = worker(clause.value);
        if (gone) add(s.id, gone);
      } else if (clause.field === 'routine.id' && context.routines && !context.routines.has(clause.value || ''))
        add(s.id, "That routine isn't here any more");
    }
  };
  // (the board's own rules, so a tag it would refuse is said here and not when it runs)
  const tags = (s: AutomationStep, given: readonly string[]) => {
    for (const wrong of new Set(given.map((t) => tagNameProblem(splitTag(t).name)).filter(Boolean)))
      add(s.id, wrong.replace(/\.$/, ''));
    if (new Set(given.map(tagKey)).size > TAGS_PER_TASK) add(s.id, `A task can have up to ${TAGS_PER_TASK} tags`);
  };
  for (const s of g.steps) {
    const names = namesFor(g, s.id);
    const fields = new Set(names.fields);
    const texts = new Set(names.texts);
    for (const name of new Set(textsOf(s).flatMap(namesIn)))
      if (!texts.has(name) && !(names.webhook && isWebhookPath(name)))
        add(
          s.id,
          isWebhookName(name)
            ? `{{${name}}} is only there when a webhook starts it`
            : name.endsWith('.output')
              ? `{{${name}}} isn't the result of an earlier step`
              : `There is nothing called {{${name}}} here`,
        );
    switch (s.kind) {
      case 'trigger.event':
        if (!s.config.events.length) add(s.id, 'Choose what starts it');
        checks(s, s.config.only, fields, false);
        break;
      case 'trigger.webhook':
        checks(s, s.config.only, fields, true);
        break;
      case 'trigger.schedule':
        if (s.config.schedule.type !== 'daily' && s.config.schedule.type !== 'interval')
          add(s.id, 'Choose when it runs');
        break;
      case 'condition.values':
        if (!s.config.clauses.length) add(s.id, 'Choose what to check');
        checks(s, s.config, fields, names.webhook);
        break;
      case 'condition.tasks': {
        const gone = worker(s.config.assignee);
        if (gone) add(s.id, gone);
        break;
      }
      case 'condition.ask':
        if (!s.config.agentId) add(s.id, 'Choose the agent to ask');
        else if (context.agents && !context.agents.has(s.config.agentId)) add(s.id, "That agent isn't here any more");
        if (!s.config.question.trim()) add(s.id, 'Write the question');
        break;
      case 'action.create_task': {
        if (!s.config.title.trim()) add(s.id, 'Give the task a title');
        tags(s, s.config.tags);
        const gone = worker(s.config.assignee);
        if (gone) add(s.id, gone);
        break;
      }
      case 'action.change_task': {
        const c = s.config;
        const trigger = triggers[0];
        if (c.task === 'trigger') {
          if (trigger?.kind !== 'trigger.event' || !trigger.config.events.every((e) => EVENTS[e].group === 'task'))
            add(s.id, "What starts this isn't about a task: choose one an earlier step made");
        } else if (!stepsBefore(g, s.id).some((x) => x.id === c.task && x.kind === 'action.create_task'))
          add(s.id, 'Choose a task that an earlier step made');
        if (
          c.status === undefined &&
          c.priority === undefined &&
          c.assignee === undefined &&
          !c.addTags.length &&
          !c.removeTags.length &&
          !c.comment.trim()
        )
          add(s.id, 'Choose what changes');
        tags(s, c.addTags);
        const gone = worker(c.assignee || '');
        if (gone) add(s.id, gone);
        break;
      }
      case 'action.ask': {
        const gone = s.config.who ? worker(s.config.who) : 'Choose who to ask';
        if (gone) add(s.id, gone);
        if (!s.config.instruction.trim()) add(s.id, 'Write what they should do');
        break;
      }
      case 'action.routine':
        if (!s.config.routineId) add(s.id, 'Choose the routine');
        else if (context.routines && !context.routines.has(s.config.routineId))
          add(s.id, "That routine isn't here any more");
        break;
      case 'action.draft':
        if (!s.config.text.trim()) add(s.id, 'Write the post');
        break;
      case 'action.notify':
        if (!s.config.text.trim()) add(s.id, 'Write the message');
        break;
      default:
        break;
    }
  }
  return out;
}
