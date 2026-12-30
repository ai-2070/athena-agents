// What happens in a project, told to its automations: tasks, posts and routines report it here as they are saved.
// This file only passes it on and keeps a short log to test with; engine.ts decides what starts. (It imports nothing
// that saves tasks, posts or routines: they import it.)
import { AsyncLocalStorage } from 'node:async_hooks';
import { activeProject, emit, projectData, withProject } from '../store.ts';
import { readJSON, uid, writeJSON } from '../util.ts';
import type { AutomationEvent, AutomationValue } from '../../shared/types.ts';

const KEEP = 200;
const KEEP_MS = 30 * 24 * 3_600_000;
const LOGGED_TEXT = 2000;

// ---------- which automation is behind a change ----------
/** The automation run that work going on now belongs to. */
export interface Cause {
  automationId: string;
  runId: string;
  depth: number;
  /** false once the run ended: timers it started may outlive it, and what they do isn't its doing any more */
  going: boolean;
}
const cause = new AsyncLocalStorage<Cause>();
export const causedBy = <T>(c: Cause, fn: () => T): T => cause.run(c, fn);
export const currentCause = (): Cause | undefined => {
  const c = cause.getStore();
  return c?.going ? c : undefined;
};

// What automations work on right now (project and id): an agent's change to it over the MCP bridge comes in as a
// request of its own, outside causedBy, but still counts as part of that run.
const busy = new Map<string, number>();
const busyKey = (id: string) => `${activeProject().id}\n${id}`;
/** Marks what a run is about while it goes; gives back how to unmark it. */
export function workingOn(id: string, depth: number): () => void {
  const key = busyKey(id);
  const before = busy.get(key);
  busy.set(key, Math.max(before || 0, depth));
  return () => {
    if (before === undefined) busy.delete(key);
    else busy.set(key, before);
  };
}

/** How many automations in a row led to a change. Your own change starts from 0 again. */
export function depthOf(by: string, subjectId: string, saved = 0): number {
  const c = currentCause()?.depth || 0;
  return by === 'you' ? c : Math.max(c, saved, busy.get(busyKey(subjectId)) || 0);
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
  writeJSON(file(), [...recentEvents().filter((e) => e.at > since), shortened(event)].slice(-KEEP));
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
