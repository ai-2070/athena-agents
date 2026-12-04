// Live terminals in the browser (like Agent Office's desks): PowerShell, Claude Code, Hermes, Orca or an agent.
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import pty from '@lydell/node-pty';
import type { IPty } from '@lydell/node-pty';
import type { WebSocket } from 'ws';
import type { Agent, Terminal } from '../shared/types.ts';
import fs from 'node:fs';
import path from 'node:path';
import { which, uid, IS_WIN, HOME, shimTarget, dataPath, ensureDir } from './util.ts';
import { activeProject, emit, log } from './store.ts';
import { prepareFiles, claudeArgs, claudeEnv } from './engines/claude.ts';
import { hermesArgs } from './engines/hermes.ts';
import { codexLaunch, terminalPromptFile } from './engines/codex.ts';
import { terminalArgs as piTerminalArgs } from './engines/pi.ts';
import { bridgeEnv } from './engines/cli.ts';
import { openclawTerminalArgs } from './engines/openclaw.ts';
import { terminalLaunch as opencodeTerminal } from './engines/opencode.ts';
import { buildSystemPrompt } from './engines/index.ts';
import { withPtyReader } from './ptyread.ts';
import { workspaceOf } from './tools.ts';

/** A live terminal: what the browser sees (Terminal) plus the pty, its scrollback and the sockets watching it. */
export interface TerminalSession extends Terminal {
  pty: IPty;
  buffer: string;
  clients: Set<WebSocket>;
  /** what the names of its own files in runtime/<agent id> have in them (an agent's terminal) */
  fileTag?: string;
  /** a Claude Code agent's terminal: its conversation's session id, so a restart can carry on with it */
  claudeSession?: string;
}

export interface CreateTerminalOptions {
  kind?: 'shell' | 'agent' | 'command' | string;
  agent?: Agent | null;
  command?: string | null;
  args?: string[];
  title?: string | null;
  cwd?: string | null;
  cols?: number;
  rows?: number;
  /** an agent's terminal this one takes the place of (a restart on the agent's new engine or model): it is closed,
   *  and a Claude Code conversation carries on in the new one when both are Claude Code */
  replaces?: string | null;
}

const sessions = new Map<string, TerminalSession>();
const MAX_BUFFER = 400_000;
// A viewer this far behind (a slow connection) is let go rather than kept in memory: it connects again and gets the
// screen as it is then (the last MAX_BUFFER of output).
const MAX_BEHIND = 4_000_000;
export function send(ws: Pick<WebSocket, 'readyState' | 'bufferedAmount' | 'close' | 'send'>, d: string): void {
  if (ws.readyState !== 1) return;
  if (ws.bufferedAmount > MAX_BEHIND) return void ws.close(4008, 'fell behind');
  ws.send(d);
}

/** A terminal's process id (for checks that it really ended). */
export const terminalPid = (id: string): number | null => sessions.get(id)?.pty.pid ?? null;

export function listTerminals(): Terminal[] {
  return [...sessions.values()].map(
    ({ id, title, agentId, launch, createdAt, exited, exitCode, command, projectId }) => ({
      id,
      title,
      agentId,
      ...(launch ? { launch } : {}),
      createdAt,
      exited,
      exitCode,
      command,
      ...(projectId ? { projectId } : {}),
    }),
  );
}

const SESSION_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** Claude Code saved this conversation (it does once something was said): only then can --resume open it. */
export function claudeSessionSaved(id: string): boolean {
  if (!SESSION_ID.test(id)) return false;
  const projects = path.join(process.env.CLAUDE_CONFIG_DIR || path.join(HOME, '.claude'), 'projects');
  try {
    return fs.readdirSync(projects).some((d) => fs.existsSync(path.join(projects, d, `${id}.jsonl`)));
  } catch {
    return false;
  }
}

/** What a terminal starts for a command: the program and its arguments (see the .cmd note below). */
export function ptyCommand(command: string, args: string[]): { file: string; argv: string[] } {
  let file = which(command) || command;
  let argv = args;
  if (IS_WIN && /\.(cmd|bat)$/i.test(file)) {
    // An npm-installed CLI (codex.cmd, claude.cmd) only starts node with its script: that starts directly, so its
    // arguments reach it as they are. Anything else goes through cmd.exe, which reads & | < > ^ % ! " as its own:
    // an argument with one is refused rather than split into another command.
    const direct = shimTarget(file);
    if (direct) {
      argv = [...direct.args, ...args];
      file = direct.command;
    } else {
      const bad = args.find((a) => /["%!^&|<>\r\n]/.test(String(a)));
      if (bad !== undefined)
        throw new Error(
          `This argument has characters that can't be passed safely to ${file}: ${String(bad).slice(0, 80)}`,
        );
      argv = ['/d', '/c', file, ...args];
      file = process.env.ComSpec || 'cmd.exe';
    }
  }
  return { file, argv };
}

function spawnPty(
  command: string,
  args: string[],
  {
    cwd,
    env,
    cols = 120,
    rows = 32,
  }: { cwd?: string | null; env?: NodeJS.ProcessEnv | null; cols?: number; rows?: number },
): IPty {
  const { file, argv } = ptyCommand(command, args);
  return withPtyReader(() =>
    pty.spawn(file, argv, {
      name: 'xterm-256color',
      cols,
      rows,
      cwd: cwd || HOME,
      env: { ...(env || process.env), TERM: 'xterm-256color', COLORTERM: 'truecolor' },
    }),
  );
}

export function createTerminal({
  kind = 'shell',
  agent = null,
  command = null,
  args = [],
  title = null,
  cwd = null,
  cols,
  rows,
  replaces = null,
}: CreateTerminalOptions): { id: string; title: string } {
  let cmd: string;
  let argv: string[] = [];
  let env = process.env;
  let dir = cwd || HOME;
  let name = title;
  // the files an agent's terminal reads its brief and settings from are its own (another project's copy of the
  // agent, or a terminal opened later, writes its own), and go when it is closed
  const fileTag = `terminal-${uid()}`;
  // the agent's terminal this one replaces: only one of the same agent, in the project this one opens in
  const old = replaces ? sessions.get(replaces) : undefined;
  const replaced = old && agent && old.agentId === agent.id && old.projectId === activeProject().id ? old : undefined;
  let claudeSession: string | undefined;
  if (kind === 'agent' && agent) {
    dir = workspaceOf(agent);
    if (agent.engine === 'claude-code') {
      const files = prepareFiles(agent, buildSystemPrompt(agent), '', fileTag);
      cmd = 'claude';
      argv = claudeArgs(agent, { ...files, interactive: true });
      env = claudeEnv(agent);
      // its own session id, so a restart on another model carries on with the same conversation
      const earlier = replaced?.claudeSession;
      if (earlier && claudeSessionSaved(earlier)) {
        claudeSession = earlier;
        argv.push('--resume', earlier);
      } else {
        claudeSession = randomUUID();
        argv.push('--session-id', claudeSession);
      }
    } else if (agent.engine === 'hermes') {
      cmd = 'hermes';
      argv = hermesArgs(agent, { interactive: true });
      // Hermes keeps its own system prompt: the agent's instructions start the session as its first message (as a run
      // sends them), from a file of this terminal's own
      const brief = path.join(ensureDir(dataPath('runtime', agent.id)), `hermes-${fileTag}.md`);
      fs.writeFileSync(
        brief,
        `${buildSystemPrompt(agent)}\n\n---\n\n(These are your instructions for this session. Say in one line that you are ready, then wait for the user.)`,
      );
      argv.push('--query-file', brief);
    } else if (agent.engine === 'codex') {
      cmd = 'codex';
      const launch = codexLaunch(agent, {
        interactive: true,
        promptFile: terminalPromptFile(agent, buildSystemPrompt(agent), fileTag),
      });
      argv = launch.args;
      env = { ...process.env, ...launch.env };
    } else if (agent.engine === 'pi' || agent.engine === 'omp') {
      cmd = agent.engine;
      argv = piTerminalArgs(agent.engine, agent, buildSystemPrompt(agent), fileTag);
      env = { ...process.env, ...bridgeEnv(agent.id) };
    } else if (agent.engine === 'openclaw') {
      cmd = 'openclaw';
      argv = openclawTerminalArgs(agent);
    } else if (agent.engine === 'opencode') {
      cmd = 'opencode';
      const launch = opencodeTerminal(agent, buildSystemPrompt(agent), fileTag);
      argv = launch.args;
      env = launch.env;
    } else
      throw new Error(
        'API-model agents chat in the dashboard; open a terminal for a Claude Code, Codex, Hermes, pi, oh-my-pi, OpenClaw or opencode agent.',
      );
    name ||= `${agent.emoji || ''} ${agent.name}`.trim();
  } else if (kind === 'command' && command) {
    cmd = command;
    argv = args;
    name ||= [command, ...args].join(' ');
  } else {
    cmd = IS_WIN ? 'powershell.exe' : process.env.SHELL || 'bash';
    argv = IS_WIN ? ['-NoLogo'] : [];
    name ||= 'PowerShell';
  }
  if (!which(cmd) && !IS_WIN) throw new Error(`${cmd} was not found.`);
  // (the old one ends first: a conversation carried on isn't written by two programs at once)
  if (replaced) closeTerminal(replaced.id);
  const p = spawnPty(cmd, argv, { cwd: dir, env, cols, rows });
  const id = uid('t');
  const s: TerminalSession = {
    id,
    title: name,
    agentId: agent?.id || null,
    command: [cmd, ...argv].join(' ').slice(0, 300),
    pty: p,
    buffer: '',
    clients: new Set(),
    createdAt: Date.now(),
    exited: false,
    exitCode: null,
    projectId: activeProject().id,
    ...(kind === 'agent' && agent
      ? { fileTag, launch: { engine: agent.engine, model: agent.model || '', effort: agent.effort || '' } }
      : {}),
    ...(claudeSession ? { claudeSession } : {}),
  };
  p.onData((d) => {
    s.buffer += d;
    if (s.buffer.length > MAX_BUFFER) s.buffer = s.buffer.slice(-MAX_BUFFER);
    for (const ws of s.clients) send(ws, d);
  });
  p.onExit(({ exitCode }) => {
    s.exited = true;
    s.exitCode = exitCode;
    const msg = `\r\n\x1b[90m[process exited with code ${exitCode}]\x1b[0m\r\n`;
    s.buffer += msg;
    for (const ws of s.clients) if (ws.readyState === 1) ws.send(msg);
    emit('terminals');
  });
  sessions.set(id, s);
  emit('terminals');
  log('terminal', `Opened terminal: ${name}`, { agentId: agent?.id });
  return { id, title: name };
}

export function attachTerminal(id: string | null, ws: WebSocket) {
  const s = sessions.get(id ?? '');
  if (!s) {
    ws.close(4004, 'no such terminal');
    return;
  }
  s.clients.add(ws);
  if (s.buffer) ws.send(s.buffer);
  ws.on('message', (raw) => {
    let msg: { type?: string; data?: string; cols?: number; rows?: number };
    try {
      msg = JSON.parse(raw.toString()) as typeof msg;
    } catch {
      return;
    }
    if (s.exited) return;
    if (msg.type === 'input') s.pty.write(msg.data as string);
    else if (msg.type === 'resize' && msg.cols! > 0 && msg.rows! > 0) {
      try {
        s.pty.resize(Math.min(msg.cols!, 500), Math.min(msg.rows!, 200));
      } catch {
        /* exited */
      }
    }
  });
  ws.on('close', () => s.clients.delete(ws));
}

export function closeTerminal(id: string): boolean {
  const s = sessions.get(id);
  if (!s) return false;
  try {
    s.pty.kill();
  } catch {
    /* gone */
  }
  // (on Windows the terminal's own kill waits until it has printed something. ConPTY prints its own setup at once,
  // so that comes; it and what it started are ended by its process id as well, in case)
  if (IS_WIN && !s.exited && s.pty.pid)
    try {
      spawn('taskkill', ['/pid', String(s.pty.pid), '/t', '/f'], { windowsHide: true, stdio: 'ignore' }).on(
        'error',
        () => {},
      );
    } catch {
      /* gone */
    }
  for (const ws of s.clients) ws.close();
  if (s.agentId && s.fileTag) {
    const dir = dataPath('runtime', s.agentId);
    try {
      for (const n of fs.readdirSync(dir)) if (n.includes(s.fileTag)) fs.rmSync(path.join(dir, n), { force: true });
    } catch {
      /* none left */
    }
  }
  sessions.delete(id);
  emit('terminals');
  return true;
}

export function closeAll() {
  for (const id of [...sessions.keys()]) closeTerminal(id);
}
