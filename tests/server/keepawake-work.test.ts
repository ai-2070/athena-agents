// What counts as work for Keep computer awake's Agent setting, besides runs: an agent's own terminal printing, and
// a routine or workflow due to run soon.
import { afterEach, describe, expect, it } from 'vitest';
import { agentPrintedWithin } from '../../server/terminals.ts';
import { scheduleDueWithin } from '../../server/workflows.ts';
import { routines } from '../../server/store.ts';
import type { Routine } from '../../shared/types.ts';

describe("an agent's terminal", () => {
  const now = 1_000_000;
  it('counts while it printed something lately', () => {
    expect(agentPrintedWithin([{ agentId: 'a1', exited: false, lastOutput: now - 5_000 }], 60_000, now)).toBe(true);
  });
  it("doesn't once it went quiet, ended, or is no agent's", () => {
    expect(agentPrintedWithin([{ agentId: 'a1', exited: false, lastOutput: now - 61_000 }], 60_000, now)).toBe(false);
    expect(agentPrintedWithin([{ agentId: 'a1', exited: true, lastOutput: now - 1_000 }], 60_000, now)).toBe(false);
    expect(agentPrintedWithin([{ agentId: null, exited: false, lastOutput: now - 1_000 }], 60_000, now)).toBe(false);
    expect(agentPrintedWithin([{ agentId: 'a1', exited: false }], 60_000, now)).toBe(false);
  });
});

describe('a schedule coming up', () => {
  const routine = (patch: Partial<Routine>): Routine =>
    routines.save({ id: `r-${Math.random()}`, name: 'Check', text: 'hi', mentions: [], enabled: true, ...patch });
  afterEach(() => {
    for (const r of routines.list()) routines.remove(r.id);
  });

  it('counts a routine due within the time given, not one further off or switched off', () => {
    const now = Date.now();
    const hourly = routine({ schedule: { type: 'interval', minutes: 60 }, lastScheduledAt: now - 50 * 60_000 });
    expect(scheduleDueWithin(15 * 60_000, now)).toBe(true);
    expect(scheduleDueWithin(5 * 60_000, now)).toBe(false);
    routines.save({ ...hourly, enabled: false });
    expect(scheduleDueWithin(15 * 60_000, now)).toBe(false);
  });

  it('counts a daily one whose time is near', () => {
    const now = new Date();
    now.setHours(8, 50, 0, 0);
    routine({ schedule: { type: 'daily', times: ['09:00'] }, lastScheduledAt: now.getTime() - 60_000 });
    expect(scheduleDueWithin(15 * 60_000, now.getTime())).toBe(true);
    expect(scheduleDueWithin(5 * 60_000, now.getTime())).toBe(false);
  });
});
