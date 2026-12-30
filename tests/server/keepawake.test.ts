// Keep computer awake (server/keepawake.ts): the helper for each system, and when the wake lock is taken and let go.
// The helper is a fake process here, except in the tests of the real helper (Windows and Mac): those hold the lock
// for a moment and let it go.
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import type { ChildProcess } from 'node:child_process';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  RETRY_MS,
  awakeCommand,
  createKeepAwake,
  keepAwakeStatus,
  startKeepAwake,
  stopKeepAwake,
  windowsScript,
} from '../../server/keepawake.ts';
import type { AwakeHelper, KeepAwakeOptions } from '../../server/keepawake.ts';
import { bus, emit, saveSettings } from '../../server/store.ts';
import type { KeepAwake, KeepAwakeStatus, ServerEvent } from '../../shared/types.ts';

class FakeChild extends EventEmitter {
  killed = false;
  stdout = new PassThrough();
  stderr = new PassThrough();
  kill() {
    this.killed = true;
    queueMicrotask(() => this.emit('exit', null, 'SIGTERM'));
    return true;
  }
  /** the helper prints a line */
  say(line: string) {
    this.stdout.write(`${line}\n`);
  }
}

function fakeSpawn(spawned: { cmd: string; args: string[]; child: FakeChild }[]): KeepAwakeOptions['spawn'] {
  return (cmd, args) => {
    const child = new FakeChild();
    spawned.push({ cmd, args, child });
    queueMicrotask(() => child.emit('spawn'));
    return child as unknown as ChildProcess;
  };
}

function setup(start: KeepAwake = 'off', command: AwakeHelper = { cmd: 'helper', args: ['--hold'] }) {
  let mode: KeepAwake = start;
  let busy = false;
  const spawned: { cmd: string; args: string[]; child: FakeChild }[] = [];
  const said: KeepAwakeStatus[] = [];
  const failures: string[] = [];
  const control = createKeepAwake({
    mode: () => mode,
    busy: () => busy,
    command,
    graceMs: 1000,
    changed: (s) => said.push(s),
    failed: (why) => failures.push(why),
    spawn: fakeSpawn(spawned),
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
const decode = (h: AwakeHelper) => Buffer.from(h.args.at(-1)!, 'base64').toString('utf16le');

afterEach(() => {
  vi.useRealTimers();
  stopKeepAwake();
});

describe('the helper for each system', () => {
  it('watches this process, so it ends with the server', () => {
    expect(awakeCommand('darwin', 42)).toEqual({ cmd: 'caffeinate', args: ['-i', '-w', '42'] });
    expect(awakeCommand('aix', 42)).toBeNull();
  });

  it('Linux: blocks sleep only (an idle lock keeps the screen on in some desktops), and says when it holds it', () => {
    const linux = awakeCommand('linux', 42)!;
    expect(linux.cmd).toBe('systemd-inhibit');
    expect(linux.args).toContain('--what=sleep');
    expect(linux.args.join(' ')).not.toContain('idle');
    expect(linux.args.slice(-3)).toEqual(['sh', '-c', 'echo ready; exec tail --pid=42 -f /dev/null']);
    expect(linux.says).toBe(true);
  });

  it('Windows: any failing step ends the script, and it says when the lock is held', () => {
    const win = awakeCommand('win32', 42)!;
    expect(win.cmd).toBe('powershell.exe');
    expect(win.args).toContain('-EncodedCommand');
    expect(win.says).toBe(true);
    const script = decode(win);
    expect(script).toBe(windowsScript(42));
    expect(script.split('\n')[0]).toBe("$ErrorActionPreference = 'Stop'");
    expect(script).toContain('[uint32]2147483649');
    // Modern Standby sleeps when the screen turns off: the screen is kept on there
    expect(script).toContain('[uint32]2147483651');
    expect(script).toContain('if ($t::SetThreadExecutionState($flags) -eq 0) { exit 1 }');
    expect(script.indexOf("'ready")).toBeLessThan(script.indexOf('Wait-Process -Id 42'));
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

  it('turned off before the helper started: it is ended and never counts as held', async () => {
    const t = setup('on');
    t.control.sync();
    t.set('off');
    t.control.sync();
    await tick();
    await tick();
    expect(t.spawned[0]!.child.killed).toBe(true);
    expect(t.control.status()).toEqual({ held: false, available: true });
    expect(t.said).toEqual([]);
    expect(t.failures).toEqual([]);
  });

  it('a helper that says when it holds the lock is held only then', async () => {
    const t = setup('on', { cmd: 'helper', args: [], says: true });
    t.control.sync();
    await tick();
    expect(t.control.status().held).toBe(false);
    t.spawned[0]!.child.say('ready');
    await tick();
    expect(t.control.status()).toEqual({ held: true, available: true });
  });

  it('says when the screen is kept on too', async () => {
    const t = setup('on', { cmd: 'helper', args: [], says: true });
    t.control.sync();
    t.spawned[0]!.child.say('ready screen');
    await tick();
    expect(t.control.status()).toEqual({ held: true, available: true, screen: true });
    t.set('off');
    t.control.sync();
    expect(t.control.status()).toEqual({ held: false, available: true });
  });

  it('agent: holds while an agent works, and lets go a while after the last work ends', async () => {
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

  it('switching from On to Agent with nothing going lets go at once', async () => {
    const t = setup('on');
    t.control.sync();
    await tick();
    expect(t.control.status().held).toBe(true);
    t.set('agent');
    t.control.sync();
    expect(t.spawned[0]!.child.killed).toBe(true);
    expect(t.control.status().held).toBe(false);
  });

  it('a helper that fails is tried again later, each time a while longer, and said once', async () => {
    vi.useFakeTimers();
    const t = setup('on');
    t.control.sync();
    await vi.advanceTimersByTimeAsync(0);
    t.spawned[0]!.child.stderr.write('Failed to inhibit: Access denied\n');
    await vi.advanceTimersByTimeAsync(0);
    t.spawned[0]!.child.emit('exit', 1, null);
    expect(t.control.status()).toEqual({ held: false, available: false });
    expect(t.failures).toEqual(["Couldn't keep the computer awake: Failed to inhibit: Access denied"]);
    t.control.sync();
    expect(t.spawned).toHaveLength(1);
    // the first wait
    await vi.advanceTimersByTimeAsync(RETRY_MS[0]);
    t.control.sync();
    expect(t.spawned).toHaveLength(2);
    t.spawned[1]!.child.emit('error', new Error('spawn helper ENOENT'));
    // the second wait is longer
    await vi.advanceTimersByTimeAsync(RETRY_MS[0]);
    t.control.sync();
    expect(t.spawned).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(RETRY_MS[1] - RETRY_MS[0]);
    t.control.sync();
    expect(t.spawned).toHaveLength(3);
    expect(t.failures).toHaveLength(1);
    // it works this time
    await vi.advanceTimersByTimeAsync(0);
    expect(t.control.status()).toEqual({ held: true, available: true });
  });

  it('a new setting tries a failed helper again at once', async () => {
    const t = setup('on');
    t.control.sync();
    await tick();
    t.spawned[0]!.child.emit('exit', 1, null);
    expect(t.failures[0]).toContain('helper stopped');
    t.set('agent');
    t.control.sync();
    expect(t.control.status().available).toBe(true);
    t.set('on');
    t.control.sync();
    expect(t.spawned).toHaveLength(2);
  });

  it('a helper that held the lock a good while and then stopped is news again', async () => {
    vi.useFakeTimers();
    const t = setup('on');
    t.control.sync();
    await vi.advanceTimersByTimeAsync(0);
    t.spawned[0]!.child.emit('exit', 1, null);
    await vi.advanceTimersByTimeAsync(RETRY_MS[0]);
    t.control.sync();
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    t.spawned[1]!.child.emit('exit', 1, null);
    expect(t.failures).toHaveLength(2);
    // and it is tried again after the first wait, not a longer one
    await vi.advanceTimersByTimeAsync(RETRY_MS[0]);
    t.control.sync();
    expect(t.spawned).toHaveLength(3);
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

describe("the app's own", () => {
  it('follows the setting and the work, and tells open tabs', async () => {
    const spawned: { cmd: string; args: string[]; child: FakeChild }[] = [];
    const events: ServerEvent[] = [];
    const listen = (ev: ServerEvent) => ev.type === 'awake' && events.push(ev);
    bus.on('event', listen);
    let busy = false;
    try {
      expect(keepAwakeStatus()).toBeUndefined();
      startKeepAwake(() => busy, { command: { cmd: 'helper', args: [] }, spawn: fakeSpawn(spawned), graceMs: 0 });
      expect(spawned).toHaveLength(0);
      saveSettings({ keepAwake: 'on' });
      await tick();
      expect(spawned).toHaveLength(1);
      expect(keepAwakeStatus()).toEqual({ held: true, available: true });
      expect(events.at(-1)).toMatchObject({ type: 'awake', held: true, available: true });
      // Agent: a run starting and ending is heard
      saveSettings({ keepAwake: 'agent' });
      expect(keepAwakeStatus()!.held).toBe(false);
      busy = true;
      emit('runs');
      await tick();
      expect(spawned).toHaveLength(2);
      expect(keepAwakeStatus()!.held).toBe(true);
      busy = false;
      emit('runs');
      await new Promise((r) => setTimeout(r, 5));
      expect(keepAwakeStatus()!.held).toBe(false);
      expect(events.at(-1)).toMatchObject({ held: false });
    } finally {
      bus.off('event', listen);
      saveSettings({ keepAwake: 'off' });
    }
  });

  it('starting again replaces the last one', async () => {
    const first: { cmd: string; args: string[]; child: FakeChild }[] = [];
    const second: { cmd: string; args: string[]; child: FakeChild }[] = [];
    try {
      startKeepAwake(() => false, { command: { cmd: 'one', args: [] }, spawn: fakeSpawn(first) });
      startKeepAwake(() => false, { command: { cmd: 'two', args: [] }, spawn: fakeSpawn(second) });
      saveSettings({ keepAwake: 'on' });
      await tick();
      expect(first).toHaveLength(0);
      expect(second).toHaveLength(1);
      stopKeepAwake();
      expect(second[0]!.child.killed).toBe(true);
      expect(keepAwakeStatus()).toBeUndefined();
    } finally {
      saveSettings({ keepAwake: 'off' });
    }
  });
});

// The real helper: it takes the lock and lets it go (Windows in CI, a Mac here).
describe.runIf(process.platform === 'win32' || process.platform === 'darwin')('the real helper on this system', () => {
  const run = (command: AwakeHelper | null) => {
    const failures: string[] = [];
    const control = createKeepAwake({ mode: () => 'on', busy: () => false, command, failed: (w) => failures.push(w) });
    return { control, failures };
  };
  // (PowerShell first compiles a little code: 3 to 5 seconds in CI, but over 30 on a slow Windows runner)
  const until = async (ok: () => boolean, ms = 90_000) => {
    for (const end = Date.now() + ms; Date.now() < end && !ok();) await new Promise((r) => setTimeout(r, 50));
  };

  it('holds the lock', { timeout: 100_000 }, async () => {
    const { control, failures } = run(awakeCommand());
    control.sync();
    await until(() => control.status().held || failures.length > 0);
    expect(failures).toEqual([]);
    expect(control.status().held).toBe(true);
    control.stop();
    expect(control.status().held).toBe(false);
  });

  it.runIf(process.platform === 'win32')(
    'Windows: a step that fails ends the helper, and the setting says so',
    { timeout: 100_000 },
    async () => {
      const broken = windowsScript(process.pid).replace('kernel32.dll', 'athena-no-such.dll');
      const helper = awakeCommand('win32')!;
      const { control, failures } = run({
        ...helper,
        args: [...helper.args.slice(0, -1), Buffer.from(broken, 'utf16le').toString('base64')],
      });
      control.sync();
      await until(() => failures.length > 0);
      expect(failures).toHaveLength(1);
      expect(control.status()).toEqual({ held: false, available: false });
      control.stop();
    },
  );
});
