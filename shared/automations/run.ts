// How an automation decides: whether an event starts it, and what each question answers. Pure, so a real run, a test
// and a replay all agree; the server gives it the event and the board's tasks and does what the actions say.
import { stepSubtitle } from './describe.ts';
import type { Names } from './describe.ts';
import { EVENTS, FIELDS, fieldInfo, isWebhookPath } from './events.ts';
import { tagKey } from '../boardtags.ts';
import { isCondition, isTrigger, stepsFrom, triggerOf } from './graph.ts';
import { fillText, namesIn, oneLine, valueText } from './template.ts';
import { textsOf } from './validate.ts';
import type { TextValues } from './template.ts';
import type {
  Automation,
  AutomationAction,
  AutomationChecks,
  AutomationClause,
  AutomationEvent,
  AutomationGraph,
  AutomationTrigger,
  AutomationValue,
  BoardStatus,
  TasksConditionStep,
} from '../types.ts';

/** Automations that set each other off stop after this many in a row. */
export const MAX_CHAIN = 3;

const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

export function clauseHolds(c: AutomationClause, value: AutomationValue | undefined): boolean {
  const want = c.value || '';
  const text = valueText(value);
  switch (c.op) {
    case 'exists':
      return text.trim() !== '';
    case 'empty':
      return text.trim() === '';
    case 'is':
      return same(text, want);
    case 'is_not':
      return !same(text, want);
    case 'contains':
    case 'not_contains': {
      // (a list is of tags, and has a whole one: "bug" isn't in "debugging", but it is "🐛 Bug" as the board shows it)
      const has = Array.isArray(value)
        ? value.some((v) => tagKey(v) === tagKey(want))
        : text.toLowerCase().includes(want.trim().toLowerCase());
      return c.op === 'contains' ? has : !has;
    }
    case 'starts_with': {
      // (an answer may open with a mark or bold: "**APPROVED**: …")
      const [has, start] = [text, want].map((x) => x.trim().toLowerCase());
      return has.startsWith(start) || has.replace(/^[^\p{L}\p{N}]+/u, '').startsWith(start);
    }
    case 'over':
    case 'under': {
      const n = Number(text);
      if (!text.trim() || !Number.isFinite(n)) return false;
      return c.op === 'over' ? n > Number(want) : n < Number(want);
    }
  }
}

/** Whether the checks hold (none: yes). */
export function checksHold(c: AutomationChecks, values: TextValues): boolean {
  if (!c.clauses.length) return true;
  return c.join === 'all'
    ? c.clauses.every((x) => clauseHolds(x, values[x.field]))
    : c.clauses.some((x) => clauseHolds(x, values[x.field]));
}

/** One field out of what a webhook sent: 'webhook.body.issue.title'. Lists count from 0. What came in a form's only
 *  field, "payload" (GitHub's default), is read as if it were sent by itself. */
export function webhookField(body: unknown, name: string): AutomationValue | undefined {
  const found = fieldIn(body, name);
  if (found !== undefined || !body || typeof body !== 'object' || Object.keys(body).join() !== 'payload') return found;
  return fieldIn((body as { payload: unknown }).payload, name);
}
function fieldIn(body: unknown, name: string): AutomationValue | undefined {
  if (!isWebhookPath(name)) return undefined;
  let at: unknown = body;
  for (const key of name.split('.').slice(2)) {
    if (!at || typeof at !== 'object' || !Object.hasOwn(at, key)) return undefined;
    at = (at as Record<string, unknown>)[key];
  }
  if (at === null || typeof at === 'string' || typeof at === 'number' || typeof at === 'boolean') return at;
  return JSON.stringify(at);
}

/** Every part of what a webhook sent that the automation names, by its full name. */
export function webhookValues(g: AutomationGraph, sent: string): TextValues {
  let body: unknown;
  try {
    body = JSON.parse(sent);
  } catch {
    return {};
  }
  const named = g.steps.flatMap((s) => [
    ...textsOf(s).flatMap(namesIn),
    ...('only' in s.config ? s.config.only.clauses : 'clauses' in s.config ? s.config.clauses : []).map((c) => c.field),
  ]);
  return Object.fromEntries(named.filter(isWebhookPath).map((name) => [name, webhookField(body, name)]));
}

/** (whole where its parts are read, cut where a text or a check names all of it) */
const MAX_SENT = 16_000;
const sentValues = (g: AutomationGraph, sent: string): TextValues => {
  const cut = (v: AutomationValue | undefined) =>
    typeof v === 'string' && v.length > MAX_SENT
      ? `${v.slice(0, MAX_SENT)}\n… (cut: ${v.length - MAX_SENT} more characters)`
      : v;
  const parts = Object.entries(webhookValues(g, sent)).map(([k, v]) => [k, cut(v)]);
  return { ...Object.fromEntries(parts), 'webhook.body': cut(sent) };
};

/** Everything a run's texts and checks can name when it starts. */
export const valuesFor = (
  a: Pick<Automation, 'name' | 'graph'>,
  event: AutomationEvent | null,
  input = '',
): TextValues => ({
  ...event?.fields,
  ...(event?.type === 'webhook' ? sentValues(a.graph, valueText(event.fields['webhook.body'])) : {}),
  input,
  date: new Date().toLocaleDateString(),
  'automation.name': a.name,
  'event.summary': event
    ? `${event.type === 'webhook' ? 'Webhook' : EVENTS[event.type].label}: ${oneLine(event.subject.title)}`
    : '',
});

/** Whether this event starts it (a schedule and Run now have none). */
export function triggerMatches(t: AutomationTrigger, e: AutomationEvent, values: TextValues = e.fields): boolean {
  if (t.kind === 'trigger.event')
    return e.type !== 'webhook' && t.config.events.includes(e.type) && checksHold(t.config.only, values);
  return t.kind === 'trigger.webhook' && e.type === 'webhook' && checksHold(t.config.only, values);
}

/** A board task as the board question reads it. */
export interface BoardFact {
  status: BoardStatus;
  assignee: string;
  tags: string[];
  /** the automation that made it, at which step and about what */
  automationId?: string;
  stepId?: string;
  about?: string;
}
export function boardAnswer(
  c: TasksConditionStep['config'],
  tasks: readonly BoardFact[],
  automationId: string | undefined,
): { answer: boolean; count: number } {
  const count = tasks.filter(
    (t) =>
      (c.statuses.length ? c.statuses.includes(t.status) : t.status !== 'done') &&
      (!c.assignee || t.assignee === c.assignee) &&
      (!c.tag.trim() || t.tags.some((x) => tagKey(x) === tagKey(c.tag))) &&
      (c.from === 'anywhere' || (!!automationId && t.automationId === automationId)),
  ).length;
  // ("there aren't any" is about none at all, whatever number was set before)
  return { count, answer: c.has ? count >= Math.max(1, c.atLeast) : count === 0 };
}

/** What the checks read, for the run's record: "Task column: In review". */
export function readWords(c: AutomationChecks, values: TextValues): string {
  return c.clauses
    .map(({ field }) => {
      const info = fieldInfo(field);
      const raw = valueText(values[field]);
      const text = info.options?.[raw] ?? raw;
      const short = text.length > 80 ? `${text.slice(0, 79)}…` : text;
      return `${FIELDS[field] ? info.label : field}: ${short || '(empty)'}`;
    })
    .join(' · ');
}

// ---------- a test: what would happen ----------
/**
 * - starts: it would start
 * - yes / no: what a question answers
 * - depends: it can't be known before it runs (an agent's answer, or a check of one)
 * - would: an action it would do
 * - maybe: an action it would do, depending on an answer before it
 * - skipped: on the branch not taken, or it wouldn't start
 */
export type PreviewStatus = 'starts' | 'yes' | 'no' | 'depends' | 'would' | 'maybe' | 'skipped';
export interface PreviewStep {
  status: PreviewStatus;
  /** what it read, or why */
  note?: string;
}
export interface Preview {
  starts: boolean;
  steps: Record<string, PreviewStep>;
  /** the actions it would do, or might */
  actions: { stepId: string; kind: AutomationAction['kind']; maybe: boolean }[];
}

/** Walks an automation without doing anything: no agent is asked and nothing changes. event null: Run now, or its
 *  schedule. */
export function previewRun(
  g: AutomationGraph,
  event: AutomationEvent | null,
  {
    values = {},
    tasks = [],
    automationId,
    names,
  }: { values?: TextValues; tasks?: readonly BoardFact[]; automationId?: string; names?: Names },
): Preview {
  const steps: Preview['steps'] = {};
  const actions: Preview['actions'] = [];
  const root = triggerOf(g);
  const byId = new Map(g.steps.map((s) => [s.id, s]));
  const all: TextValues = { ...event?.fields, ...values };
  const skip = (id: string) => {
    for (const x of stepsFrom(g, id)) steps[x] = { status: 'skipped' };
  };
  if (!root) return { starts: false, steps, actions };
  const starts = !event || triggerMatches(root, event, all);
  if (!starts) {
    skip(root.id);
    const read = 'only' in root.config ? readWords(root.config.only, all) : '';
    steps[root.id] = { status: 'skipped', note: `This wouldn't start it.${read ? ` ${read}` : ''}` };
    return { starts, steps, actions };
  }
  const willSay = (s: AutomationAction): string => {
    const open =
      s.kind === 'action.create_task' &&
      s.config.onlyOneOpen &&
      !!automationId &&
      tasks.some(
        (t) =>
          t.status !== 'done' &&
          t.automationId === automationId &&
          t.stepId === s.id &&
          (t.about || '') === (event?.subject.id || ''),
      );
    if (open) return 'The task it made before is still open, so it would make no other.';
    // (what an earlier step will answer isn't known yet)
    const text = fillText(stepSubtitle(s, names), all, (name) =>
      name.endsWith('.output') && !Object.hasOwn(all, name) ? '[its answer]' : null,
    );
    return oneLine(text, 400);
  };
  // (known: the results earlier steps would give aren't, so a check of one depends on them)
  const visit = (id: string, maybe: boolean) => {
    const s = byId.get(id);
    if (!s || steps[id]) return;
    const next = g.edges.filter((e) => e.from === id);
    if (isTrigger(s)) steps[id] = { status: 'starts', ...(event ? { note: event.subject.title } : {}) };
    else if (!isCondition(s)) {
      const note = willSay(s);
      steps[id] = { status: maybe ? 'maybe' : 'would', ...(note ? { note } : {}) };
      actions.push({ stepId: id, kind: s.kind, maybe });
    } else {
      let answer: boolean | null = null;
      let note: string | undefined;
      if (s.kind === 'condition.ask') note = 'The agent would decide.';
      else if (s.kind === 'condition.tasks') {
        const r = boardAnswer(s.config, tasks, automationId);
        answer = r.answer;
        note = `${r.count} on the board now`;
      } else if (s.config.clauses.some((c) => c.field.endsWith('.output') && !Object.hasOwn(all, c.field)))
        note = "It checks an earlier step's result.";
      else {
        answer = checksHold(s.config, all);
        note = readWords(s.config, all);
      }
      steps[id] = { status: answer === null ? 'depends' : answer ? 'yes' : 'no', ...(note ? { note } : {}) };
      for (const e of next) {
        if (answer === null) visit(e.to, true);
        else if ((e.branch === 'yes') === answer) visit(e.to, maybe);
        else skip(e.to);
      }
      return;
    }
    for (const e of next) visit(e.to, maybe);
  };
  visit(root.id, false);
  return { starts, steps, actions };
}
