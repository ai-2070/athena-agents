// Keep computer awake (server/keepawake.ts): the helper for each system, and when the wake lock is taken and let go.
// The helper is a fake process here: nothing really keeps this computer awake.
import { EventEmitter } from 'node:events';
import type { ChildProcess } from 'node:child_process';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { awakeCommand, createKeepAwake } from '../../server/keepawake.ts';
import type { KeepAwake, KeepAwakeStatus } from '../../shared/types.ts';

class FakeChild extends EventEmitter {
  killed = false;
  kill() {
    this.killed = true;
    queueMicrotask(() => this.emit('exit', null, 'SIGTERM'));
    return true;
  }
}

function setup(start: KeepAwake = 'off') {
  let mode: KeepAwake = start;
  let busy = false;
  const spawned: { cmd: string; args: string[]; child: FakeChild }[] = [];
  const said: KeepAwakeStatus[] = [];
  const failures: string[] = [];
  const control = createKeepAwake({
    mode: () => mode,
    busy: () => busy,
    command: ['helper', ['--hold']],
    graceMs: 1000,
    changed: (s) => said.push(s),
    failed: (why) => failures.push(why),
    spawn: (cmd, args) => {
      const child = new FakeChild();
      spawned.push({ cmd, args, child });
      queueMicrotask(() => child.emit('spawn'));
      return child as unknown as ChildProcess;
    },
  });
  return {
    control,
    spawned,
    said,
    failures,
    set: (m: KeepAwake) => (mode = m),
    work: (b: boolean) => (busy = b),
  };
}
const tick = () => new Promise((r) => setTimeout(r, 0));

afterEach(() => vi.useRealTimers());

describe('the helper for each system', () => {
  it('watches this process, so it ends with the server', () => {
    expect(awakeCommand('darwin', 42)).toEqual(['caffeinate', ['-i', '-w', '42']]);
    const [linux, largs] = awakeCommand('linux', 42)!;
    expect(linux).toBe('systemd-inhibit');
    expect(largs).toContain('--what=idle:sleep');
    expect(largs.slice(-4)).toEqual(['tail', '--pid=42', '-f', '/dev/null']);
    const [win, wargs] = awakeCommand('win32', 42)!;
    expect(win).toBe('powershell.exe');
    expect(wargs.at(-1)).toContain('SetThreadExecutionState([uint32]2147483649)');
    expect(wargs.at(-1)).toContain('Wait-Process -Id 42');
    expect(awakeCommand('aix', 42)).toBeNull();
  });
});

describe('keeping the computer awake', () => {
  it('off: holds nothing', () => {
    const t = setup('off');
    t.work(true);
    t.control.sync();
    expect(t.spawned).toHaveLength(0);
    expect(t.control.status()).toEqual({ held: false, available: true });
  });

  it('on: holds the lock until turned off, with or without work', async () => {
    const t = setup('on');
    t.control.sync();
    t.control.sync();
    await tick();
    expect(t.spawned).toHaveLength(1);
    expect(t.spawned[0]).toMatchObject({ cmd: 'helper', args: ['--hold'] });
    expect(t.control.status()).toEqual({ held: true, available: true });
    t.set('off');
    t.control.sync();
    await tick();
    expect(t.spawned[0]!.child.killed).toBe(true);
    expect(t.control.status().held).toBe(false);
    expect(t.failures).toEqual([]);
    expect(t.said.map((s) => s.held)).toEqual([true, false]);
  });

  it('agent: holds while an agent works, and lets go a while after the last run ends', async () => {
    vi.useFakeTimers();
    const t = setup('agent');
    t.control.sync();
    expect(t.spawned).toHaveLength(0);
    t.work(true);
    t.control.sync();
    await vi.advanceTimersByTimeAsync(0);
    expect(t.control.status().held).toBe(true);
    t.work(false);
    t.control.sync();
    await vi.advanceTimersByTimeAsync(500);
    // another turn starts before the grace ends: the same helper goes on
    t.work(true);
    t.control.sync();
    await vi.advanceTimersByTimeAsync(2000);
    expect(t.spawned).toHaveLength(1);
    expect(t.control.status().held).toBe(true);
    t.work(false);
    t.control.sync();
    await vi.advanceTimersByTimeAsync(1000);
    expect(t.spawned[0]!.child.killed).toBe(true);
    expect(t.control.status().held).toBe(false);
  });

  it('a helper that fails is not started again until the setting changes', async () => {
    const t = setup('on');
    t.control.sync();
    await tick();
    t.spawned[0]!.child.emit('exit', 1, null);
    expect(t.control.status()).toEqual({ held: false, available: false });
    expect(t.failures[0]).toContain('helper stopped');
    t.control.sync();
    expect(t.spawned).toHaveLength(1);
    t.set('agent');
    t.control.sync();
    expect(t.control.status().available).toBe(true);
    t.set('on');
    t.control.sync();
    expect(t.spawned).toHaveLength(2);
  });

  it('a missing program is no crash: the setting says it is not available', async () => {
    const t = setup('on');
    t.control.sync();
    t.spawned[0]!.child.emit('error', new Error('spawn helper ENOENT'));
    await tick();
    expect(t.control.status()).toEqual({ held: false, available: false });
    expect(t.failures).toEqual(["Couldn't keep the computer awake: spawn helper ENOENT"]);
  });

  it('a system with no helper is never available', () => {
    const control = createKeepAwake({ mode: () => 'on', busy: () => false, command: null });
    control.sync();
    expect(control.status()).toEqual({ held: false, available: false });
  });
});
