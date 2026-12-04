// Keeps the computer from sleeping (Settings › Keep computer awake): always, while an agent works, or never.
// A small helper process holds the wake lock. It watches this server's process id and ends with it, so a crash never
// leaves the computer awake. The setting is the app's, not a project's: runs in every project count.
import { spawn as nodeSpawn } from 'node:child_process';
import type { ChildProcess, SpawnOptions } from 'node:child_process';
import { bus, emit, getSettings, log } from './store.ts';
import type { KeepAwake, KeepAwakeStatus } from '../shared/types.ts';

/** The helper that holds the wake lock on this system until process `pid` ends; null where there is none. */
export function awakeCommand(
  platform: string = process.platform,
  pid: number = process.pid,
): [string, string[]] | null {
  if (platform === 'darwin') return ['caffeinate', ['-i', '-w', String(pid)]];
  if (platform === 'win32') {
    // ES_CONTINUOUS | ES_SYSTEM_REQUIRED, held by this thread until it ends (written whole: 0x80000001 is negative
    // in PowerShell)
    const script = [
      `$t = Add-Type -Name Awake -Namespace Athena -PassThru -MemberDefinition '[DllImport("kernel32.dll")] public static extern uint SetThreadExecutionState(uint f);'`,
      '[void]$t::SetThreadExecutionState([uint32]2147483649)',
      `Wait-Process -Id ${pid} -ErrorAction SilentlyContinue`,
    ].join('; ');
    return ['powershell.exe', ['-NoProfile', '-NonInteractive', '-WindowStyle', 'Hidden', '-Command', script]];
  }
  if (platform === 'linux')
    return [
      'systemd-inhibit',
      [
        '--what=idle:sleep',
        '--who=Athena Agents',
        '--why=Keeping the computer awake',
        '--mode=block',
        'tail',
        `--pid=${pid}`,
        '-f',
        '/dev/null',
      ],
    ];
  return null;
}

type Spawn = (cmd: string, args: string[], opts: SpawnOptions) => ChildProcess;

export interface KeepAwakeOptions {
  mode: () => KeepAwake;
  /** whether an agent (or the Brain) is working now */
  busy: () => boolean;
  /** said when the lock is taken or let go */
  changed?: (status: KeepAwakeStatus) => void;
  /** a helper could not start or stopped by itself */
  failed?: (why: string) => void;
  command?: [string, string[]] | null;
  spawn?: Spawn;
  /** Agent: how long the lock stays after the last run ends, so turns that follow one another don't let it go */
  graceMs?: number;
}

export interface KeepAwakeControl {
  /** Takes or lets go of the lock for the mode and the work now. */
  sync(): void;
  status(): KeepAwakeStatus;
  stop(): void;
}

export function createKeepAwake(o: KeepAwakeOptions): KeepAwakeControl {
  const command = o.command === undefined ? awakeCommand() : o.command;
  const spawn: Spawn = o.spawn ?? nodeSpawn;
  const grace = o.graceMs ?? 60_000;
  let child: ChildProcess | null = null;
  let held = false;
  let broken = false; // the helper failed: not tried again until the mode changes
  let lastMode = o.mode();
  let release: ReturnType<typeof setTimeout> | null = null;

  const status = (): KeepAwakeStatus => ({ held, available: !!command && !broken });
  const setHeld = (next: boolean) => {
    if (held === next) return;
    held = next;
    o.changed?.(status());
  };

  // helpers this side ended (an exit after that is no failure)
  const released = new WeakSet<ChildProcess>();
  const fail = (c: ChildProcess, why: string) => {
    if (child !== c) return;
    child = null;
    broken = true;
    o.failed?.(`Couldn't keep the computer awake: ${why}`);
    if (held) setHeld(false);
    else o.changed?.(status());
  };

  const hold = () => {
    if (child || broken || !command) return;
    const c = spawn(command[0], command[1], { stdio: 'ignore', windowsHide: true });
    child = c;
    c.once('spawn', () => child === c && setHeld(true));
    c.once('error', (e: Error) => fail(c, e.message));
    c.once('exit', () => {
      if (!released.has(c)) fail(c, `${command[0]} stopped.`);
    });
  };

  const letGo = () => {
    if (release) clearTimeout(release);
    release = null;
    const c = child;
    if (!c) return;
    child = null;
    released.add(c);
    c.kill();
    setHeld(false);
  };

  const sync = () => {
    const mode = o.mode();
    if (mode !== lastMode) {
      lastMode = mode;
      if (broken) {
        broken = false;
        o.changed?.(status());
      }
    }
    if (mode === 'on' || (mode === 'agent' && o.busy())) {
      if (release) clearTimeout(release);
      release = null;
      hold();
    } else if (mode === 'agent' && child) {
      release ??= setTimeout(letGo, grace);
      release.unref?.();
    } else letGo();
  };

  return { sync, status, stop: letGo };
}

// ---------- the app's own ----------
let app: KeepAwakeControl | null = null;

/** Whether the computer is kept awake now (for the page); undefined before the server started it. */
export const keepAwakeStatus = (): KeepAwakeStatus | undefined => app?.status();

/** Starts following the setting and the runs (`busy`: any run is going, in any project). */
export function startKeepAwake(busy: () => boolean): KeepAwakeControl {
  app?.stop();
  const control = createKeepAwake({
    mode: () => getSettings().keepAwake ?? 'off',
    busy,
    changed: (status) => emit('awake', { ...status }),
    failed: (why) => log('error', why),
  });
  app = control;
  bus.on('event', (ev) => {
    if (app === control && (ev.type === 'settings' || ev.type === 'runs')) control.sync();
  });
  // (a run can end without a 'runs' event when its process dies: look again now and then)
  setInterval(() => app === control && control.sync(), 30_000).unref();
  // the helpers end with this process anyway; this lets go a moment sooner
  process.once('exit', () => control.stop());
  control.sync();
  return control;
}
