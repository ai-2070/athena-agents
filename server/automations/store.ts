// The saved automations: reading, saving and deleting them, and who and what their steps can name.
import crypto from 'node:crypto';
import { agents, automationRuns, automations, log, routines } from '../store.ts';
import { cooldown, perDay } from './clean.ts';
import { getTeam, isStepList, listTeams } from '../teams.ts';
import { uid } from '../util.ts';
import { automationDeleted } from '../webhooks/store.ts';
import { canonical } from '../../shared/canonical.ts';
import { cleanSchedule } from '../../shared/routines.ts';
import { starterGraph, triggerOf } from '../../shared/automations/graph.ts';
import { validateGraph } from '../../shared/automations/validate.ts';
import type { AutomationContext, AutomationProblem } from '../../shared/automations/validate.ts';
import type { Automation, AutomationGraph, AutomationListing, AutomationRun } from '../../shared/types.ts';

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
    cooldownMinutes: cooldown(patch.cooldownMinutes, old?.cooldownMinutes),
    perDay: perDay(patch.perDay, old?.perDay),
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

/** Every automation by name, with its latest run. */
export function listAutomations(): AutomationListing[] {
  const runs = automationRuns
    .list()
    .filter((r) => r.status !== 'skipped')
    .sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
  const context = automationContext();
  return automations
    .list()
    .sort((a, b) => a.name.localeCompare(b.name))
    .map((a) => {
      const last = runs.find((r) => r.automationId === a.id);
      const { graph: _graph, steps: _steps, ...lastRun } = last || ({} as AutomationRun);
      return { ...a, lastRun: last ? lastRun : null, problems: validateGraph(a.graph, context).length };
    });
}

/** Puts an earlier version back, or a deleted one (which comes back off). One that is on stays on only if the earlier
 *  steps are still complete. */
export function restoreAutomation(version: Automation): Automation {
  const now = automations.get(version.id);
  const enabled = !!now?.enabled && !problemsOf(version.graph).length;
  return automations.save({
    ...version,
    enabled,
    lastScheduledAt: Date.now(),
    tested: now?.tested,
  });
}

/** Notes that these steps were tested (what the Brain needs before it switches one on). */
export function markTested(a: Automation): void {
  const code = graphCode(a.graph);
  if (a.tested !== code) automations.save({ ...a, tested: code });
}

/** Deletes one and its past runs (its going runs are stopped first: engine.ts). The tasks it made stay; its webhooks
 *  are turned off. */
export function forgetAutomation(id: string): void {
  const a = automations.get(id);
  if (!a) return;
  automations.remove(id);
  automationDeleted(id);
  for (const r of automationRuns.list()) if (r.automationId === id) automationRuns.remove(r.id);
  log('automation', `Deleted automation "${a.name}"`);
}
