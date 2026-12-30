// Tests an automation, saved or as it is on the page: what it would do about something that happened, or how often it
// would have started lately. It only reads: no agent is asked, and nothing starts or changes.
import { automations } from '../store.ts';
import { cooldown, perDay } from './clean.ts';
import { boardFacts } from './engine.ts';
import { automationNames, graphCode, markTested, problemsOf, refusal } from './store.ts';
import { eventsFor } from './webhook.ts';
import { triggerOf } from '../../shared/automations/graph.ts';
import { replay } from '../../shared/automations/replay.ts';
import type { AutomationTest } from '../../shared/automations/replay.ts';
import { previewRun, valuesFor } from '../../shared/automations/run.ts';
import type { AutomationGraph } from '../../shared/types.ts';

export interface TestRequest {
  /** The saved one; graph and the rest: what to test instead of what is saved. */
  id?: string;
  name?: string;
  graph?: AutomationGraph;
  cooldownMinutes?: number;
  perDay?: number;
  /** What happened to test it on. Without it, one that starts on events is tested on all of the log. */
  eventId?: string;
  input?: string;
}

export function testAutomation(t: TestRequest): AutomationTest {
  const saved = t.id ? automations.get(t.id) : null;
  if (t.id && !saved) throw refusal('That automation is unavailable.', 404);
  const graph = t.graph ?? saved?.graph;
  if (!graph) throw refusal('Choose the automation to test.');
  const wrong = problemsOf(graph);
  if (wrong.length) throw refusal(`It isn't ready to test: ${wrong.map((p) => p.message).join('. ')}.`);
  const a = {
    id: saved?.id,
    name: t.name ?? saved?.name ?? '',
    graph,
    cooldownMinutes: cooldown(t.cooldownMinutes, saved?.cooldownMinutes),
    perDay: perDay(t.perDay, saved?.perDay),
  };
  const events = eventsFor(saved?.id);
  const event = (t.eventId && events.find((e) => e.id === t.eventId)) || null;
  if (t.eventId && !event) throw refusal('That is no longer in the list of what happened.', 404);
  const kind = triggerOf(graph)!.kind;
  const all = !event && (kind === 'trigger.event' || kind === 'trigger.webhook');
  const facts = { tasks: boardFacts(), names: automationNames() };
  const out: AutomationTest = {
    event,
    preview: all
      ? null
      : previewRun(graph, event, { ...facts, values: valuesFor(a, event, t.input), automationId: a.id }),
    replay: all ? replay(a, events, facts) : null,
  };
  if (saved && graphCode(saved.graph) === graphCode(graph)) markTested(saved);
  return out;
}
