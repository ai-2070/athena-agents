// What happens in a project, told to its automations: tasks, posts and routines report it here as they are saved.
// This file only passes it on and keeps a short log to test with; engine.ts decides what starts. (It imports nothing
// that saves tasks, posts or routines: they import it.)
import { AsyncLocalStorage } from 'node:async_hooks';
import { activeProject, emit, projectData, withProject } from '../store.ts';
import { readJSON, uid, writeJSON } from '../util.ts';
import type { AutomationEvent, AutomationValue, WebhookOrigin, WorkCause } from '../../shared/types.ts';

const KEEP = 200;
const KEEP_MS = 30 * 24 * 3_600_000;
const LOGGED_TEXT = 2000;

// ---------- which automation is behind a change ----------
/** The automation run that work going on now belongs to (or only a webhook, for a routine it started). */
export interface Cause extends WorkCause {
  /** false once the run ended: timers it started may outlive it, and what they do isn't its doing any more */
  going: boolean;
}
const cause = new AsyncLocalStorage<Cause | undefined>();
export const causedBy = <T>(c: Cause, fn: () => T): T => cause.run(c, fn);
export const currentCause = (): Cause | undefined => {
  const c = cause.getStore();
  return c?.going ? c : undefined;
};

/** Does work as part of what led to it (undefined: nothing did) until it is over, even when the automation's own run
 *  ended before: a task's worker, a team or a routine goes on after the step that started it. */
export async function ledBy<T>(c: Cause | undefined, fn: () => Promise<T>): Promise<T> {
  const mine = c && { ...c, going: true };
  try {
    return await cause.run(mine, fn);
  } finally {
    if (mine) mine.going = false;
  }
}

// What led to each agent run going now, and to the latest team messages. An agent's tool calls over the MCP bridge come
// in as requests of their own, and a team member may start long after the message: neither is inside causedBy.
const led = new Map<string, Cause>();
const MAX_LED = 2000;
/** Remembers what led to a run or a message (nothing, when nothing did). */
export function remember(id: string, c: WorkCause | undefined = currentCause()): void {
  if (!c) return;
  led.set(id, { ...c, going: true });
  // (a team's messages are never taken off: the oldest go)
  if (led.size > MAX_LED) led.delete(led.keys().next().value!);
}
/** A cause as it is saved, so work that goes on after a restart is still part of it. */
export const savedCause = ({ automationId, runId, depth, webhook }: WorkCause): WorkCause => ({
  ...(automationId ? { automationId } : {}),
  ...(runId ? { runId } : {}),
  depth,
  ...(webhook ? { webhook } : {}),
});
export const forget = (id: string): void => void led.delete(id);
/** The webhook behind something, of several: one whose agents ask first counts before one whose agents don't. */
export const originOf = (...from: (WebhookOrigin | undefined)[]): WebhookOrigin | undefined =>
  from.find((w) => w?.askFirst) ?? from.find((w) => w !== undefined);
/** What led to these runs or messages: the longest chain of them, and a webhook behind any of them. */
export function causeOf(...ids: (string | null | undefined)[]): Cause | undefined {
  const all = ids.flatMap((id) => (id && led.get(id)) || []);
  if (!all.length) return undefined;
  const longest = all.reduce((most, c) => (c.depth > most.depth ? c : most));
  const webhook = originOf(...all.map((c) => c.webhook));
  return { ...longest, ...(webhook ? { webhook } : {}) };
}

// What automations work on right now (project and id), with how deep each run is: whoever changes it meanwhile, it
// counts as part of the longest chain working on it.
const busy = new Map<string, number[]>();
const busyKey = (id: string) => `${activeProject().id}\n${id}`;
/** Marks what a run is about while it goes; gives back how to unmark it. */
export function workingOn(id: string, depth: number): () => void {
  const key = busyKey(id);
  busy.set(key, [...(busy.get(key) || []), depth]);
  return () => {
    // (runs end in any order: each takes off only its own)
    const left = [...(busy.get(key) || [])];
    left.splice(left.indexOf(depth), 1);
    if (left.length) busy.set(key, left);
    else busy.delete(key);
  };
}

/** How many automations in a row led to a change. Your own change starts from 0 again. */
export function depthOf(by: string, subjectId: string, saved = 0): number {
  const c = currentCause()?.depth || 0;
  return by === 'you' ? c : Math.max(c, saved, ...(busy.get(busyKey(subjectId)) || []));
}

// ---------- telling, and the log ----------
type Handler = (event: AutomationEvent) => void;
let handler: Handler | null = null;
/** The engine listens here (server/automations/engine.ts). */
export function onEvent(fn: Handler | null): void {
  handler = fn;
}

const file = () => projectData('automation-events.json');
/** A short copy for the log and a run's record: long texts cut. */
export const shortened = (e: AutomationEvent): AutomationEvent => ({
  ...e,
  fields: Object.fromEntries(
    Object.entries(e.fields).map(([k, v]): [string, AutomationValue] => [
      k,
      typeof v === 'string' && v.length > LOGGED_TEXT ? `${v.slice(0, LOGGED_TEXT)}…` : v,
    ]),
  ),
});

/** Says that something happened in the active project. Whatever it starts, starts after the change is saved. */
export function happened(what: Omit<AutomationEvent, 'id' | 'at'>): AutomationEvent {
  const event: AutomationEvent = { id: uid('ev'), at: Date.now(), ...what };
  const since = event.at - KEEP_MS;
  writeJSON(file(), [...recentEvents().filter((e) => e.at > since), shortened(event)].slice(-KEEP), {
    damaged: 'aside',
  });
  emit('automation-event', { projectId: activeProject().id, id: event.id });
  if (handler) {
    const project = activeProject();
    const fn = handler;
    setImmediate(() => withProject(project, () => fn(event)));
  }
  return event;
}

/** What happened lately in the active project, oldest first. */
export function recentEvents(): AutomationEvent[] {
  const saved = readJSON<unknown>(file(), []);
  return Array.isArray(saved) ? (saved as AutomationEvent[]) : [];
}
