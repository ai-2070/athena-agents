// The saved automations: reading, saving and deleting them, and who and what their steps can name.
import crypto from 'node:crypto';
import { agents, automationRuns, automations, log, routines } from '../store.ts';
import { getTeam, isStepList, listTeams } from '../teams.ts';
import { uid } from '../util.ts';
import { canonical } from '../../shared/canonical.ts';
import { cleanSchedule } from '../../shared/routines.ts';
import { starterGraph, triggerOf } from '../../shared/automations/graph.ts';
import { validateGraph } from '../../shared/automations/validate.ts';
import type { AutomationContext, AutomationProblem } from '../../shared/automations/validate.ts';
import type { Automation, AutomationGraph } from '../../shared/types.ts';

export const DEFAULT_COOLDOWN = 5;
export const DEFAULT_PER_DAY = 50;
export const MAX_PER_DAY = 200;
const MAX_COOLDOWN = 30 * 24 * 60;

/** An error meant for you, with what is wrong with the steps. */
export const refusal = (message: string, status = 400): Error => Object.assign(new Error(message), { status });

/** The agents, teams and routines of the active project. */
export const automationContext = (): AutomationContext => ({
  agents: new Set(agents.list().map((a) => a.id)),
  // (an old step list has nobody to talk to)
  teams: new Set(
    listTeams()
      .filter((t) => !isStepList(t))
      .map((t) => t.id),
  ),
  routines: new Set(routines.list().map((r) => r.id)),
});
export const problemsOf = (g: AutomationGraph): AutomationProblem[] => validateGraph(g, automationContext());

/** Names by what the steps store, for the words on them. */
export function automationNames(): Map<string, string> {
  return new Map([
    ...agents.list().map((a): [string, string] => [`agent:${a.id}`, a.name]),
    ...listTeams().map((t): [string, string] => [`team:${t.id}`, getTeam(t.id)?.name || t.name]),
    ...routines.list().map((r): [string, string] => [`routine:${r.id}`, r.name]),
  ]);
}

/** A short code for the steps: the same steps, the same code. */
export const graphCode = (g: AutomationGraph): string =>
  crypto.createHash('sha256').update(canonical(g)).digest('hex').slice(0, 16);

export interface AutomationPatch {
  name?: string;
  description?: string;
  graph?: AutomationGraph;
  enabled?: boolean;
  cooldownMinutes?: number;
  perDay?: number;
}

const whole = (v: number | undefined, d: number, min: number, max: number) =>
  v === undefined || !Number.isFinite(v) ? d : Math.min(max, Math.max(min, Math.round(v)));

/** Creates one (no id; off unless it says) or changes it. One that is on must be complete. */
export function saveAutomation(patch: AutomationPatch, id?: string, by = 'you'): Automation {
  const old = id ? automations.get(id) : null;
  if (id && !old) throw refusal('That automation is unavailable.', 404);
  const graph = structuredClone(patch.graph ?? old?.graph ?? starterGraph());
  const trigger = triggerOf(graph);
  if (trigger?.kind === 'trigger.schedule') trigger.config.schedule = cleanSchedule(trigger.config.schedule);
  const next: Partial<Automation> = {
    ...(old || { id: uid('au'), createdBy: by }),
    name: (patch.name ?? old?.name ?? '').trim().slice(0, 120) || 'New automation',
    description: (patch.description ?? old?.description ?? '').trim().slice(0, 500),
    graph,
    enabled: patch.enabled ?? old?.enabled ?? false,
    cooldownMinutes: whole(patch.cooldownMinutes, old?.cooldownMinutes ?? DEFAULT_COOLDOWN, 0, MAX_COOLDOWN),
    perDay: whole(patch.perDay, old?.perDay ?? DEFAULT_PER_DAY, 1, MAX_PER_DAY),
  };
  // (switching one off, or renaming it, always works, even when an agent it names is gone)
  if (next.enabled && (!old?.enabled || patch.graph !== undefined)) {
    const wrong = problemsOf(graph);
    if (wrong.length)
      throw refusal(
        `${old?.enabled ? "It's on, so its steps must be complete" : "It isn't ready to switch on"}: ${wrong.map((p) => p.message).join('. ')}.`,
      );
  }
  // a schedule switched on or changed doesn't run for a time that already passed today
  const was = old ? triggerOf(old.graph) : undefined;
  if ((next.enabled && !old?.enabled) || canonical(was) !== canonical(trigger)) next.lastScheduledAt = Date.now();
  const saved = automations.save(next);
  if (!old) log('automation', `Made automation "${saved.name}"`);
  if (!!old?.enabled !== saved.enabled)
    log(
      'automation',
      `${by === 'brain' ? 'The Brain switched' : 'Switched'} automation "${saved.name}" ${saved.enabled ? 'on' : 'off'}`,
    );
  return saved;
}

/** Notes that these steps were tested (what the Brain needs before it switches one on). */
export function markTested(a: Automation): void {
  const code = graphCode(a.graph);
  if (a.tested !== code) automations.save({ ...a, tested: code });
}

/** Deletes one and its past runs (its going runs are stopped first: engine.ts). The tasks it made stay. */
export function forgetAutomation(id: string): void {
  const a = automations.get(id);
  if (!a) return;
  automations.remove(id);
  for (const r of automationRuns.list()) if (r.automationId === id) automationRuns.remove(r.id);
  log('automation', `Deleted automation "${a.name}"`);
}
