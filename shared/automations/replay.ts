// "As if it had been on": goes over what happened lately and counts when an automation would have started, with its
// own limits, and what it would have done. Nothing runs. The board is read as it is now, not as it was then.
import { EVENTS } from './events.ts';
import { triggerOf } from './graph.ts';
import { MAX_CHAIN, previewRun, triggerMatches, valuesFor } from './run.ts';
import type { BoardFact, Preview } from './run.ts';
import type { Names } from './describe.ts';
import type { Automation, AutomationEvent, AutomationGraph } from '../types.ts';

export interface ReplayStart {
  eventId: string;
  at: number;
  /** "Task moved" */
  what: string;
  title: string;
  /** how many actions it would do, and how many more depend on an answer */
  would: number;
  maybe: number;
}
export interface Replay {
  /** When the oldest thing in the log happened (null: nothing has). */
  since: number | null;
  /** What it listens for happened this many times. */
  events: number;
  turnedDown: number;
  /** Its limits, or too many automations in a row, held it back. */
  heldBack: number;
  /** Newest first. */
  starts: ReplayStart[];
  /** By step: how often it would act, and how often it might. */
  actions: Record<string, { would: number; maybe: number }>;
}
/** What a test answers: one run, step by step, or the log gone over. */
export interface AutomationTest {
  event: AutomationEvent | null;
  preview: Preview | null;
  replay: Replay | null;
}

/** What it listens for, whatever its checks say. */
export function listensFor(g: AutomationGraph, e: AutomationEvent): boolean {
  const t = triggerOf(g);
  return t?.kind === 'trigger.webhook'
    ? e.type === 'webhook'
    : t?.kind === 'trigger.event' && e.type !== 'webhook' && t.config.events.includes(e.type);
}
export const eventLabel = (e: AutomationEvent): string => (e.type === 'webhook' ? 'Webhook' : EVENTS[e.type].label);

/** Whether this event would start it, its limits aside. */
export function wouldStart(g: AutomationGraph, e: AutomationEvent): boolean {
  const t = triggerOf(g);
  return !!t && triggerMatches(t, e, valuesFor({ name: '', graph: g }, e));
}

const DAY = 24 * 3_600_000;
export function replay(
  a: Pick<Automation, 'name' | 'graph' | 'cooldownMinutes' | 'perDay'> & { id?: string },
  events: readonly AutomationEvent[],
  { tasks, names }: { tasks?: readonly BoardFact[]; names?: Names } = {},
): Replay {
  const out: Replay = {
    since: events.length ? Math.min(...events.map((e) => e.at)) : null,
    events: 0,
    turnedDown: 0,
    heldBack: 0,
    starts: [],
    actions: {},
  };
  const last = new Map<string, number>();
  const times: number[] = [];
  for (const e of [...events].sort((x, y) => x.at - y.at)) {
    if (!listensFor(a.graph, e)) continue;
    out.events++;
    if (!wouldStart(a.graph, e)) {
      out.turnedDown++;
      continue;
    }
    const before = last.get(e.subject.id);
    const hook = e.type === 'webhook';
    // (one change can say two things: the second isn't news)
    const twin = !hook && before !== undefined && e.at - before < 100;
    const soon = !hook && before !== undefined && e.at - before < a.cooldownMinutes * 60_000;
    if (twin || soon || e.depth >= MAX_CHAIN || times.filter((t) => e.at - t < DAY).length >= a.perDay) {
      out.heldBack++;
      continue;
    }
    last.set(e.subject.id, e.at);
    times.push(e.at);
    const p = previewRun(a.graph, e, { values: valuesFor(a, e), tasks, automationId: a.id, names });
    for (const x of p.actions) {
      const n = (out.actions[x.stepId] ||= { would: 0, maybe: 0 });
      n[x.maybe ? 'maybe' : 'would']++;
    }
    const maybe = p.actions.filter((x) => x.maybe).length;
    out.starts.unshift({
      eventId: e.id,
      at: e.at,
      what: eventLabel(e),
      title: e.subject.title,
      would: p.actions.length - maybe,
      maybe,
    });
  }
  return out;
}
