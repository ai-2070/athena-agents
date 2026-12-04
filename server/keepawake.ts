// Keeps the computer from sleeping (Settings › Keep computer awake): always, while an agent works, or never.
// A small helper process holds the wake lock. It watches this server's process id and ends with it, so a crash never
// leaves the computer awake. The setting is the app's, not a project's: work in every project counts.
import { spawn as nodeSpawn } from 'node:child_process';
import type { ChildProcess, SpawnOptions } from 'node:child_process';
import { bus, emit, getSettings, log } from './store.ts';
import type { KeepAwake, KeepAwakeStatus, ServerEvent } from '../shared/types.ts';

/** A program that holds the wake lock until it ends. */
export interface AwakeHelper {
  cmd: string;
  args: string[];
  /** It prints a line "ready" once it holds the lock ("ready screen": the screen is kept on too). Without this, the
   *  lock counts as held once the program started. */
  says?: boolean;
}

// The Windows helper. With Stop, any failing step ends the script (otherwise PowerShell goes on to the wait and the
// page says Active with nothing held). Laptops with Modern Standby go to sleep when the screen turns off, whatever
// else asks: there the screen is kept on too. ES_CONTINUOUS | ES_SYSTEM_REQUIRED (| ES_DISPLAY_REQUIRED), written
// whole because 0x80000001 is negative in PowerShell. Byte 20 of SYSTEM_POWER_CAPABILITIES is AoAc (Modern Standby).
export const windowsScript = (pid: number): string =>
  [
    "$ErrorActionPreference = 'Stop'",
    `$t = Add-Type -Name Awake -Namespace Athena -PassThru -MemberDefinition '[DllImport("kernel32.dll")] public static extern uint SetThreadExecutionState(uint f); [DllImport("powrprof.dll")] [return: MarshalAs(UnmanagedType.U1)] public static extern bool GetPwrCapabilities(byte[] c);'`,
    '$c = New-Object byte[] 128',
    '$screen = $t::GetPwrCapabilities($c) -and $c[20] -ne 0',
    '$flags = if ($screen) { [uint32]2147483651 } else { [uint32]2147483649 }',
    'if ($t::SetThreadExecutionState($flags) -eq 0) { exit 1 }',
    "[Console]::Out.WriteLine($(if ($screen) { 'ready screen' } else { 'ready' }))",
    '[Console]::Out.Flush()',
    `Wait-Process -Id ${pid} -ErrorAction SilentlyContinue`,
  ].join('\n');

/** The helper that holds the wake lock on this system until process `pid` ends; null where there is none. */
export function awakeCommand(platform: string = process.platform, pid: number = process.pid): AwakeHelper | null {
  if (platform === 'darwin') return { cmd: 'caffeinate', args: ['-i', '-w', String(pid)] };
  if (platform === 'win32')
    return {
      cmd: 'powershell.exe',
      // (encoded: the script's quotes need no quoting on the command line)
      args: [
        '-NoProfile',
        '-NonInteractive',
        '-WindowStyle',
        'Hidden',
        '-EncodedCommand',
        Buffer.from(windowsScript(pid), 'utf16le').toString('base64'),
      ],
      says: true,
    };
  // Only sleep is blocked: an idle lock keeps the screen on in some desktops. The command runs once the lock is
  // taken, so its "ready" means held.
  if (platform === 'linux')
    return {
      cmd: 'systemd-inhibit',
      args: [
        '--what=sleep',
        '--who=Athena Agents',
        '--why=Keeping the computer awake',
        '--mode=block',
        'sh',
        '-c',
        `echo ready; exec tail --pid=${pid} -f /dev/null`,
      ],
      says: true,
    };
  return null;
}

type Spawn = (cmd: string, args: string[], opts: SpawnOptions) => ChildProcess;

export interface KeepAwakeOptions {
  mode: () => KeepAwake;
  /** whether an agent (or the Brain) is working now, or work is due soon */
  busy: () => boolean;
  /** said when the lock is taken or let go, or it becomes (un)available */
  changed?: (status: KeepAwakeStatus) => void;
  /** a helper could not start or stopped by itself (said once until it works again) */
  failed?: (why: string) => void;
  command?: AwakeHelper | null;
  spawn?: Spawn;
  /** Agent: how long the lock stays after the last work ends, so turns that follow one another don't let it go */
  graceMs?: number;
}

/** How long to wait before trying a failed helper again: longer each time it fails in a row. */
export const RETRY_MS = [60_000, 5 * 60_000, 15 * 60_000, 30 * 60_000] as const;
// a helper that held the lock this long and then failed starts a new run of tries
const STEADY_MS = 60_000;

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
  let heldSince = 0;
  let screen = false;
  // failed helpers in a row, and not tried again before retryAt (a new mode tries at once)
  let failures = 0;
  let retryAt = 0;
  let lastMode = o.mode();
  let release: ReturnType<typeof setTimeout> | null = null;

  const status = (): KeepAwakeStatus => ({
    held,
    available: !!command && failures === 0,
    ...(held && screen ? { screen: true } : {}),
  });
  const setHeld = (next: boolean, keepsScreen = false) => {
    if (held === next) return;
    held = next;
    screen = next && keepsScreen;
    if (next) {
      heldSince = Date.now();
      // it works: a later failure is news again
      failures = 0;
    }
    o.changed?.(status());
  };

  // helpers this side ended (an exit after that is no failure)
  const released = new WeakSet<ChildProcess>();
  const fail = (c: ChildProcess, why: string) => {
    if (child !== c) return;
    child = null;
    if (held && Date.now() - heldSince >= STEADY_MS) failures = 0;
    failures++;
    retryAt = Date.now() + RETRY_MS[Math.min(failures, RETRY_MS.length) - 1]!;
    if (failures === 1) o.failed?.(`Couldn't keep the computer awake: ${why}`);
    held = false;
    screen = false;
    o.changed?.(status());
  };

  const hold = () => {
    if (child || !command || (failures && Date.now() < retryAt)) return;
    const c = spawn(command.cmd, command.args, {
      stdio: ['ignore', command.says ? 'pipe' : 'ignore', 'pipe'],
      windowsHide: true,
    });
    child = c;
    let said = '';
    let err = '';
    if (command.says)
      c.stdout?.on('data', (d: Buffer | string) => {
        said = (said + String(d)).slice(-200);
        const ready = /^ready( screen)?\s*$/m.exec(said);
        if (ready && child === c) setHeld(true, !!ready[1]);
      });
    else c.once('spawn', () => child === c && setHeld(true));
    c.stderr?.on('data', (d: Buffer | string) => {
      err = (err + String(d)).slice(-400);
    });
    // (on, not once: an 'error' with no listener would end the server)
    c.on('error', (e: Error) => fail(c, e.message));
    c.once('exit', () => {
      if (!released.has(c)) fail(c, err.trim() || `${command.cmd} stopped.`);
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
    const switched = mode !== lastMode;
    if (switched) {
      lastMode = mode;
      retryAt = 0;
      if (failures) {
        failures = 0;
        o.changed?.(status());
      }
    }
    if (mode === 'on' || (mode === 'agent' && o.busy())) {
      if (release) clearTimeout(release);
      release = null;
      hold();
    } else if (mode === 'agent' && child && !switched) {
      // (the grace is for turns that follow one another; switching to Agent with nothing going lets go at once)
      release ??= setTimeout(letGo, grace);
      release.unref?.();
    } else letGo();
  };

  return { sync, status, stop: letGo };
}

// ---------- the app's own ----------
let app: { control: KeepAwakeControl; end: () => void } | null = null;
let exitHooked = false;

/** Whether the computer is kept awake now (for the page); undefined before the server started it. */
export const keepAwakeStatus = (): KeepAwakeStatus | undefined => app?.control.status();

/** Stops following the setting and lets go of the lock. */
export function stopKeepAwake(): void {
  app?.end();
  app = null;
}

/** Starts following the setting and the work (`busy`: any work going, in any project). Starting again replaces the
 *  last one. `options`: for tests (a fake helper). */
export function startKeepAwake(busy: () => boolean, options: Partial<KeepAwakeOptions> = {}): KeepAwakeControl {
  stopKeepAwake();
  const control = createKeepAwake({
    mode: () => getSettings().keepAwake ?? 'off',
    busy,
    changed: (status) => emit('awake', { ...status }),
    failed: (why) => log('error', why),
    ...options,
  });
  const onEvent = (ev: ServerEvent) => {
    if (ev.type === 'settings' || ev.type === 'runs' || ev.type === 'loop') control.sync();
  };
  bus.on('event', onEvent);
  // (also for what sends no event: a run whose process died, a terminal's output, a schedule coming up, a retry)
  const poll = setInterval(() => control.sync(), 15_000);
  poll.unref();
  app = {
    control,
    end: () => {
      bus.off('event', onEvent);
      clearInterval(poll);
      control.stop();
    },
  };
  if (!exitHooked) {
    exitHooked = true;
    // the helpers end with this process anyway; this lets go a moment sooner
    process.once('exit', () => app?.control.stop());
  }
  control.sync();
  return control;
}
