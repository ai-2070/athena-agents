// Automations (shared/api/automations.ts). server/automations/ saves and runs them, and refuses with a status.
import { implement } from '@orpc/server';
import { automations as contract } from '../../shared/api/automations.ts';
import { automationRuns, automations as store } from '../store.ts';
import { deleteAutomation, listAutomationRuns, runNow, stopAutomationRun } from '../automations/engine.ts';
import { listAutomations, saveAutomation } from '../automations/store.ts';
import { testAutomation } from '../automations/tryout.ts';
import { eventsFor } from '../automations/webhook.ts';
import { refuse } from './refuse.ts';

const os = implement(contract);
const GONE = 'That automation is unavailable.';

export const automationsRouter = os.router({
  list: os.list.handler(() => listAutomations()),
  create: os.create.handler(({ input }) => saveAutomation(input)),
  get: os.get.handler(({ input }) => store.get(input.id) || refuse(GONE, 404)),
  change: os.change.handler(({ input: { id, ...patch } }) => saveAutomation(patch, id)),
  remove: os.remove.handler(({ input }) => (deleteAutomation(input.id), { ok: true as const })),
  run: os.run.handler(({ input: { id, ...how } }) => runNow(id, how)),
  test: os.test.handler(({ input }) => testAutomation(input)),
  events: os.events.handler(({ input }) => eventsFor(input.automationId).reverse()),
  runs: {
    list: os.runs.list.handler(({ input }) =>
      listAutomationRuns(input.automationId || undefined).map(({ graph: _graph, steps: _steps, ...r }) => r),
    ),
    get: os.runs.get.handler(({ input }) => automationRuns.get(input.id) || refuse('That run is gone.', 404)),
    stop: os.runs.stop.handler(({ input }) => ({ ok: stopAutomationRun(input.id) })),
  },
});
