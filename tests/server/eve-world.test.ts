import fs from 'node:fs';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { createWorld } from '@workflow/world-local';
import { dataPath } from '../../server/util.ts';
import { secureWorld } from '../../runtime/eve-world/index.ts';

// Bun's built-in undici has no Agent.close(), which the store calls when it closes: deliver over node:http instead.
vi.stubEnv('WORKFLOW_NODE_HTTP', '1');
afterAll(() => vi.unstubAllEnvs());

describe('the pinned Eve local store', () => {
  it('refuses forged internal queue deliveries before parsing their bodies', async () => {
    const world = secureWorld(createWorld({ dataDir: dataPath('eve-world-guard'), recoverActiveRuns: false }));
    try {
      const prefix = '__proof_wkf_workflow_' as Parameters<typeof world.createQueueHandler>[0];
      const called = vi.fn(async () => {});
      const handler = world.createQueueHandler(prefix, called);
      const response = await handler(new Request('http://127.0.0.1/queue', { method: 'POST', body: '{' }));
      expect(response.status).toBe(401);
      expect(called).not.toHaveBeenCalled();
    } finally {
      await world.close?.();
    }
  });
  // Since 5.6.0 the store is one SQLite file: a terminal step event commits with its step or not at all, which is
  // what Athena's old patch had to add to the JSON store (and Windows can no longer refuse a file rename mid-write).
  for (const outcome of ['completed', 'failed'] as const) {
    it(`keeps a ${outcome} step across a restart and refuses a second outcome`, async () => {
      const options = { dataDir: dataPath(`eve-world-${outcome}`), recoverActiveRuns: false };
      const world = createWorld(options);
      await world.start?.();
      const call = 'step_fixture';
      let id = '';
      try {
        const created = await world.events.create(null, {
          eventType: 'run_created',
          specVersion: 9,
          eventData: { deploymentId: 'fixture', workflowName: 'workflow//fixture//work', input: new Uint8Array([1]) },
        });
        id = created.run?.runId || '';
        if (!id) throw new Error('The fixture run was not saved.');
        await world.events.create(id, {
          eventType: 'step_created',
          specVersion: 9,
          correlationId: call,
          eventData: { stepName: 'step//fixture//work', input: new Uint8Array([2]) },
        });
        await world.events.create(id, { eventType: 'step_started', specVersion: 9, correlationId: call });
        await world.events.create(id, terminal(outcome, call));
      } finally {
        await world.close?.();
      }
      expect(fs.existsSync(dataPath(`eve-world-${outcome}`, 'world.db'))).toBe(true);
      const reopened = createWorld(options);
      try {
        await reopened.start?.();
        const saved = await reopened.steps.get(id, call);
        expect(saved.status).toBe(outcome);
        expect(outcome === 'completed' ? saved.output : saved.error).toEqual(
          new Uint8Array([outcome === 'completed' ? 42 : 77]),
        );
        await expect(reopened.events.create(id, terminal(outcome, call))).rejects.toThrow();
        const history = await reopened.events.listByCorrelationId?.({ runId: id, correlationId: call });
        expect(history?.data.filter((item) => item.eventType === `step_${outcome}`)).toHaveLength(1);
      } finally {
        await reopened.close?.();
      }
    });
  }
});

function terminal(outcome: 'completed' | 'failed', call: string) {
  return outcome === 'completed'
    ? ({
        eventType: 'step_completed',
        specVersion: 9,
        correlationId: call,
        eventData: { result: new Uint8Array([42]), stepName: 'step//fixture//work' },
      } as const)
    : ({
        eventType: 'step_failed',
        specVersion: 9,
        correlationId: call,
        eventData: { error: new Uint8Array([77]), stepName: 'step//fixture//work' },
      } as const);
}
