// Live terminals in the browser (like Agent Office's desks): PowerShell, Claude Code, Hermes, Orca or an agent.
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import pty from '@lydell/node-pty';
import type { IPty } from '@lydell/node-pty';
import type { WebSocket } from 'ws';
import type { Agent, Chat, Terminal } from '../shared/types.ts';
import fs from 'node:fs';
import path from 'node:path';
import { which, uid, IS_WIN, HOME, shimTarget, dataPath, ensureDir } from './util.ts';
import { activeProject, chats, emit, log, projectById, withProject } from './store.ts';
import { prepareFiles, claudeArgs, claudeEnv } from './engines/claude.ts';
import { hermesArgs } from './engines/hermes.ts';
import { codexLaunch, terminalPromptFile } from './engines/codex.ts';
import { terminalArgs as piTerminalArgs } from './engines/pi.ts';
import { bridgeEnv } from './engines/cli.ts';
import { openclawTerminalArgs } from './engines/openclaw.ts';
import { terminalLaunch as opencodeTerminal } from './engines/opencode.ts';
import { buildSystemPrompt, isChatBusy, liveChat, onChatTurn } from './engines/index.ts';
import { addTranscript, claudeTranscript, readTranscript, transcriptSize } from './claude-transcript.ts';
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
  /** Claude Code saved that conversation (once true, it stays so), and when that was last looked for */
  saved?: boolean;
  savedLooked?: number;
  /** when it last printed something */
  lastOutput?: number;
  /** the agent's chat whose Claude Code conversation it carries on: what is said here goes back into that chat */
  chatId?: string;
  /** how far into the conversation's file the chat has been given what was said */
  transcriptAt?: number;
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
  /** an agent's terminal this one takes the place of (a restart on the agent's new engine or model, or Start again
   *  on one that ended): it is ended first, and a Claude Code conversation carries on in the new one when both are
   *  Claude Code */
  replaces?: string | null;
  /** the agent's chat it opens from (a Claude Code agent): it carries on that chat's conversation, and what is said in
   *  it goes back into the chat */
  chat?: Chat | null;
}

const sessions = new Map<string, TerminalSession>();
// restarts under way, by the terminal they replace: a second one asked for meanwhile (another tab) gets the same
const replacing = new Map<string, Promise<{ id: string; title: string }>>();
// how long a replaced program has to end on its own before it is killed, and then before the new one starts anyway
const END_WAIT = 5000;
const KILL_WAIT = 2000;
const MAX_BUFFER = 400_000;
// A viewer this far behind (a slow connection) is let go rather than kept in memory: it connects again and gets the
// screen as it is then (the last MAX_BUFFER of output).
const MAX_BEHIND = 4_000_000;
export function send(ws: Pick<WebSocket, 'readyState' | 'bufferedAmount' | 'close' | 'send'>, d: string): void {
  if (ws.readyState !== 1) return;
  if (ws.bufferedAmount > MAX_BEHIND) return void ws.close(4008, 'fell behind');
  ws.send(d);
}

/** Whether one of these is an agent's own terminal (its program's screen) that printed something within `ms`: its
 *  program is likely working. (Keep computer awake: work there runs outside the dashboard's runs.) */
export function agentPrintedWithin(
  list: Iterable<Pick<TerminalSession, 'agentId' | 'exited' | 'lastOutput'>>,
  ms: number,
  now = Date.now(),
): boolean {
  for (const s of list)
    if (s.agentId && !s.exited && s.lastOutput !== undefined && now - s.lastOutput < ms) return true;
  return false;
}
/** An agent's terminal printed something within `ms` (default a minute). */
export const agentTerminalBusy = (ms = 60_000): boolean => agentPrintedWithin(sessions.values(), ms);

/** A terminal's process id (for checks that it really ended). */
export const terminalPid = (id: string): number | null => sessions.get(id)?.pty.pid ?? null;

// (looked for at most this often while nothing was said yet: the list is read on every change of the app's state)
const SAVED_LOOK = 3000;
/** A Claude Code terminal's conversation is saved, so a restart carries on with it. */
function resumable(s: TerminalSession): boolean {
  if (!s.claudeSession) return false;
  if (!s.saved && Date.now() - (s.savedLooked || 0) >= SAVED_LOOK) {
    s.savedLooked = Date.now();
    s.saved = claudeSessionSaved(s.claudeSession);
  }
  return !!s.saved;
}

export function listTerminals(): Terminal[] {
  return [...sessions.values()].map((s) => {
    const { id, title, agentId, launch, createdAt, exited, exitCode, command, projectId, chatId } = s;
    return {
      id,
      title,
      agentId,
      ...(chatId ? { chatId } : {}),
      ...(launch ? { launch } : {}),
      ...(resumable(s) ? { resumes: true } : {}),
      createdAt,
      exited,
      exitCode,
      command,
      ...(projectId ? { projectId } : {}),
    };
  });
}

/** Claude Code saved this conversation (it does once something was said): only then can --resume open it. */
export const claudeSessionSaved = (id: string): boolean => claudeTranscript(id) !== null;

/** What was said in a terminal since the chat it carries on last heard, added to that chat (`chat`: the copy to add
 *  to, else the saved one, saved again). ended: the terminal is ending, so a tool it was still using never finishes.
 *  Returns whether the chat changed. */
function bringBack(s: TerminalSession, { chat, ended = false }: { chat?: Chat; ended?: boolean } = {}): boolean {
  if (!s.chatId || !s.claudeSession || !s.agentId) return false;
  const { text, next } = readTranscript(s.claudeSession, s.transcriptAt || 0);
  s.transcriptAt = next;
  const add = (c: Chat): boolean => {
    let changed = !!text && addTranscript(c.items, text) > 0;
    const first = c.items.find((i) => i.type === 'user');
    if (changed && c.title === 'New chat' && first?.type === 'user')
      c.title = first.text.replace(/\s+/g, ' ').slice(0, 60);
    if (ended)
      for (const it of c.items)
        if (it.type === 'tool' && it.status === 'running') {
          Object.assign(it, { status: 'error', isError: true, result: '(stopped)' });
          changed = true;
        }
    return changed;
  };
  if (chat) return add(chat);
  if (!text && !ended) return false;
  const { agentId, chatId } = s;
  try {
    return withProject(projectById(s.projectId || activeProject().id), () => {
      // (a run writing to the chat has the copy to add to, and its own tools going: it saves it)
      const live = liveChat(chatId);
      const c = live || chats.get(agentId, chatId);
      if (!c || !(live ? text && addTranscript(c.items, text) > 0 : add(c))) return false;
      if (!live) chats.save(c);
      emit('chat-note', { agentId, chatId, projectId: s.projectId });
      return true;
    });
  } catch (e) {
    log('terminal', `Couldn't add what was said in the terminal to its chat: ${e instanceof Error ? e.message : e}`);
    return false;
  }
}

/** The chat shows what was said in its terminal so far (the tab switched back to the chat). */
export function syncTerminal(id: string): boolean {
  const s = sessions.get(id);
  return !!s && bringBack(s);
}

/** An agent's chat shows what was said so far in a terminal carrying on its conversation (before it is forked); the
 *  terminal keeps going. */
export function syncChatTerminal(agentId: string, chatId: string, projectId: string = activeProject().id): boolean {
  const s = [...sessions.values()].find(
    (x) => x.chatId === chatId && x.agentId === agentId && x.projectId === projectId,
  );
  return !!s && bringBack(s);
}

// A message sent in a chat whose conversation a terminal carries on: the chat takes it back first (what was said
// there, then the terminal is ended), so one program at a time writes the conversation. Opening the terminal again
// carries it on with the chat's turns too.
onChatTurn((projectId, chat) => {
  const s = [...sessions.values()].find(
    (x) => x.chatId === chat.id && x.agentId === chat.agentId && x.projectId === projectId,
  );
  if (!s) return null;
  bringBack(s, { chat, ended: true });
  // (nothing said in it yet: no conversation to carry on)
  if (s.claudeSession && chat.sessionId === s.claudeSession && !claudeSessionSaved(s.claudeSession))
    chat.sessionId = null;
  delete s.chatId;
  return endTerminal(s);
});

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

/** Opens a terminal. One that replaces another (see CreateTerminalOptions.replaces) starts once the old program has
 *  ended, so a conversation carried on is never written by two programs at once. */
export function createTerminal(options: CreateTerminalOptions): Promise<{ id: string; title: string }> {
  // (pinned to the project it was asked in: another one opened while the old program ends doesn't get it)
  const open = () => withProject(activeProject(), () => openTerminal(options));
  const key = options.replaces;
  if (!key) return open();
  const pending = replacing.get(key);
  if (pending) return pending;
  const made = open().finally(() => replacing.delete(key));
  replacing.set(key, made);
  return made;
}

async function openTerminal({
  kind = 'shell',
  agent = null,
  command = null,
  args = [],
  title = null,
  cwd = null,
  cols,
  rows,
  replaces = null,
  chat = null,
}: CreateTerminalOptions): Promise<{ id: string; title: string }> {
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
  let resumed = false;
  // the chat whose conversation it carries on (see CreateTerminalOptions.chat)
  let chatId: string | undefined;
  if (kind === 'agent' && agent) {
    dir = workspaceOf(agent);
    if (agent.engine === 'claude-code') {
      const mine = chat && chat.agentId === agent.id && !chat.teamId && !chat.conversationId ? chat : null;
      if (mine) {
        // one program at a time writes a conversation: the chat's own terminal if it has one, never a second
        const open = [...sessions.values()].find(
          (x) => x.chatId === mine.id && x !== replaced && x.projectId === activeProject().id && !x.exited,
        );
        if (open) return { id: open.id, title: open.title };
        if (isChatBusy(mine.id))
          throw new Error(
            `${agent.name} is still answering in this chat. Wait for it or stop it, then open the terminal.`,
          );
      }
      const files = prepareFiles(agent, buildSystemPrompt(agent), '', fileTag);
      cmd = 'claude';
      argv = claudeArgs(agent, { ...files, interactive: true });
      env = claudeEnv(agent);
      // the chat's conversation, when Claude Code has it; a chat with nothing said yet takes the terminal's new one.
      // (a chat whose conversation is gone, or was on another engine, keeps its own: the terminal starts afresh)
      const said = mine?.items.some((i) => i.type === 'user' || i.type === 'assistant');
      const theirs =
        mine?.sessionId && mine.sessionEngine === 'claude-code' && claudeSessionSaved(mine.sessionId)
          ? mine.sessionId
          : undefined;
      if (mine && (theirs || !said)) chatId = mine.id;
      else if (replaced?.chatId) chatId = replaced.chatId;
      // its own session id, so a restart on another model carries on with the same conversation
      const earlier =
        replaced?.claudeSession && claudeSessionSaved(replaced.claudeSession) ? replaced.claudeSession : theirs;
      if (earlier && claudeSessionSaved(earlier)) {
        claudeSession = earlier;
        resumed = true;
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
  // what can be known to fail is checked before a terminal being replaced is ended, so a restart that can't start
  // leaves the old one running
  try {
    if (!which(cmd) && !IS_WIN) throw new Error(`${cmd} was not found.`);
    if (!fs.existsSync(dir)) throw new Error(`The folder it starts in is missing: ${dir}`);
  } catch (e) {
    if (agent) removeFiles(agent.id, fileTag);
    throw e;
  }
  if (replaced) await endTerminal(replaced);
  let p: IPty;
  try {
    p = spawnPty(cmd, argv, { cwd: dir, env, cols, rows });
  } catch (e) {
    if (agent) removeFiles(agent.id, fileTag);
    if (!replaced) throw e;
    const why = e instanceof Error ? e.message : String(e);
    throw new Error(`The old terminal was ended, but the new one couldn't start: ${why}`);
  }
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
    // (a conversation carried on is saved already)
    ...(claudeSession ? { claudeSession, ...(resumed ? { saved: true } : {}) } : {}),
    // (the chat has heard what was said before it starts)
    ...(chatId && claudeSession ? { chatId, transcriptAt: transcriptSize(claudeSession) } : {}),
  };
  // a chat with nothing said yet carries on the terminal's conversation from now on
  // (read again: a terminal it replaced may have just added to it)
  const fresh = chatId && claudeSession && chat?.id === chatId ? chats.get(chat.agentId, chatId) : null;
  if (fresh && fresh.sessionId !== claudeSession) {
    fresh.sessionId = claudeSession!;
    fresh.sessionEngine = 'claude-code';
    delete fresh.reseed;
    delete fresh.context;
    chats.save(fresh);
  }
  p.onData((d) => {
    s.lastOutput = Date.now();
    s.buffer += d;
    if (s.buffer.length > MAX_BUFFER) s.buffer = s.buffer.slice(-MAX_BUFFER);
    for (const ws of s.clients) send(ws, d);
  });
  p.onExit(({ exitCode }) => {
    s.exited = true;
    s.exitCode = exitCode;
    bringBack(s, { ended: true });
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

/** Closes a terminal and waits until its program has ended: killed if it hasn't after END_WAIT. */
function endTerminal(s: TerminalSession): Promise<void> {
  if (s.exited) {
    closeTerminal(s.id);
    return Promise.resolve();
  }
  return new Promise<void>((resolve) => {
    let kill: ReturnType<typeof setTimeout> | undefined;
    let giveUp: ReturnType<typeof setTimeout> | undefined;
    const done = () => {
      clearTimeout(kill);
      clearTimeout(giveUp);
      watch.dispose();
      resolve();
    };
    const watch = s.pty.onExit(done);
    kill = setTimeout(() => {
      // (on Windows closeTerminal already ended it and what it started by force)
      if (!IS_WIN)
        try {
          s.pty.kill('SIGKILL');
        } catch {
          /* gone */
        }
      giveUp = setTimeout(done, KILL_WAIT);
    }, END_WAIT);
    closeTerminal(s.id);
  });
}

/** Removes the files an agent's terminal had of its own in runtime/<agent id>. */
function removeFiles(agentId: string, fileTag: string): void {
  const dir = dataPath('runtime', agentId);
  try {
    for (const n of fs.readdirSync(dir)) if (n.includes(fileTag)) fs.rmSync(path.join(dir, n), { force: true });
  } catch {
    /* none left */
  }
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
  bringBack(s, { ended: true });
  if (s.agentId && s.fileTag) removeFiles(s.agentId, s.fileTag);
  sessions.delete(id);
  emit('terminals');
  return true;
}

export function closeAll() {
  for (const id of [...sessions.keys()]) closeTerminal(id);
}
