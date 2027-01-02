// OpenAI Codex engine: runs `codex exec --json` (your ChatGPT login via `codex login`, or an API key),
// resuming the same Codex thread so the conversation continues. The dashboard tools come in as an MCP server.
import fs from 'node:fs';
import path from 'node:path';
import {
  which,
  spawnCommand,
  killTree,
  run as runCmd,
  BRIDGE_SCRIPT,
  START_SCRIPT,
  PORT,
  HOME,
  dataPath,
  ensureDir,
} from '../util.ts';
import { activeProject, internalToken, emit } from '../store.ts';
import { isSecretVar, listServers, startable } from '../mcp.ts';
import { workspaceOf } from '../tools.ts';
import { effortFor } from '../../shared/effort.ts';
import { splitContent } from '../toolimages.ts';
import type { Agent } from '../../shared/types.ts';
import type { EngineRunArgs, EngineResult } from './index.ts';
import { BRAIN_ID } from '../brainmcp.ts';
import { NotSent, SessionGone } from './cli.ts';
import { sceneDir } from '../scene/history.ts';
import { buildsScenes } from '../scene/tools.ts';

/** EngineStatus['codex'] plus the first line of `codex login status` and where codex is. */
export interface CodexStatus {
  installed: boolean;
  loggedIn: boolean;
  version: string | null;
  how?: string;
}

/** An item in `codex exec --json` events (only the fields used here). */
interface CodexItem {
  id: string;
  type?: string;
  text?: string;
  command?: string;
  aggregated_output?: string | null;
  exit_code?: number | null;
  server?: string;
  tool?: string;
  arguments?: Record<string, unknown>;
  result?: unknown;
  error?: unknown;
  status?: string;
  changes?: { path: string }[];
  query?: string;
  message?: string;
}

interface CodexUsage {
  input_tokens?: number;
  output_tokens?: number;
}

/** One line of `codex exec --json`. */
interface CodexEvent {
  type?: string;
  thread_id?: string;
  usage?: CodexUsage | null;
  error?: { message?: string };
  message?: string;
  item?: CodexItem;
}

// checking: the `codex login status` under way (until it ends, value is the last answer, or "not signed in" at first)
const statusCache: { at: number; value: CodexStatus; checking: Promise<void> | null } = {
  at: 0,
  value: { installed: false, loggedIn: false, version: null },
  checking: null,
};
export function status(): CodexStatus & { path: string | null } {
  const exe = which('codex');
  if (Date.now() - statusCache.at > 60_000) {
    statusCache.at = Date.now();
    if (exe) {
      const checking = Promise.all([
        runCmd('codex', ['--version'], { timeout: 20000 }),
        runCmd('codex', ['login', 'status'], { timeout: 20000 }),
      ])
        .then(([v, l]) => {
          const out = `${l.stdout}\n${l.stderr}`;
          const was = statusCache.value;
          statusCache.value = {
            installed: true,
            version: v.stdout.trim().replace(/^codex-cli\s*/, ''),
            loggedIn: /logged in/i.test(out) && !/not logged in/i.test(out),
            how: out.trim().split('\n')[0],
          };
          // open pages ask for the state again, so they don't keep showing "sign in" from before the check
          if (was.loggedIn !== statusCache.value.loggedIn || was.version !== statusCache.value.version) emit('engines');
        })
        .catch(() => {})
        .finally(() => statusCache.checking === checking && (statusCache.checking = null));
      statusCache.checking = checking;
    } else statusCache.value = { installed: false, loggedIn: false, version: null };
  }
  return { ...statusCache.value, installed: !!exe, path: exe };
}
/** status(), once a check that is under way has finished: right after the server starts, status() alone
 *  still says "not signed in" for a second or two. */
export async function checkedStatus(): Promise<CodexStatus & { path: string | null }> {
  status();
  if (statusCache.checking) await statusCache.checking;
  return status();
}
export const refreshStatus = () => (statusCache.at = 0);

// ---------- models ----------
export interface CodexModel {
  id: string;
  name: string;
  description?: string;
}
// Used when Codex can't say what it has (not installed, or too old for `codex debug models`).
export const FALLBACK_MODELS: CodexModel[] = [
  { id: 'gpt-6-astra', name: 'GPT-6-Astra', description: 'Frontier intelligence for the most demanding work.' },
];

/** The models in Codex's catalog (what `codex debug models` prints, or its models_cache.json), in Codex's own order.
 *  Hidden ones (internal helpers like the auto-review model) are left out. */
export function parseModels(text: string): CodexModel[] {
  let j: unknown;
  try {
    j = JSON.parse(text.slice(Math.max(0, text.indexOf('{'))));
  } catch {
    return [];
  }
  const rows =
    j && typeof j === 'object' && Array.isArray((j as { models?: unknown }).models)
      ? ((j as { models: unknown[] }).models as Record<string, unknown>[])
      : [];
  return rows
    .filter((m) => m && typeof m === 'object' && typeof m.slug === 'string' && m.slug && m.visibility !== 'hide')
    .map((m, i) => ({ m, i, p: typeof m.priority === 'number' ? m.priority : Infinity }))
    .sort((a, b) => a.p - b.p || a.i - b.i)
    .map(({ m }) => ({
      id: String(m.slug),
      name: typeof m.display_name === 'string' && m.display_name ? m.display_name : String(m.slug),
      ...(typeof m.description === 'string' && m.description ? { description: m.description } : {}),
    }));
}

let modelsCache: { at: number; list: CodexModel[] } = { at: 0, list: [] };
/** The models Codex can use with this login, newest first. Falls back to a short built-in list. */
export async function listModels(): Promise<CodexModel[]> {
  if (modelsCache.list.length && Date.now() - modelsCache.at < 5 * 60_000) return modelsCache.list;
  let list: CodexModel[] = [];
  if (which('codex'))
    list = parseModels(
      (
        await runCmd('codex', ['debug', 'models'], { timeout: 30000, maxBytes: 20_000_000 }).catch(() => ({
          stdout: '',
        }))
      ).stdout,
    );
  if (!list.length) {
    // an older Codex without `debug models` still keeps the catalog it fetched
    const file = path.join(process.env.CODEX_HOME || path.join(HOME, '.codex'), 'models_cache.json');
    try {
      list = parseModels(fs.readFileSync(file, 'utf8'));
    } catch {
      /* no cache */
    }
  }
  if (list.length) modelsCache = { at: Date.now(), list };
  return list.length ? list : FALLBACK_MODELS;
}
export const clearModelsCache = (): void => void (modelsCache = { at: 0, list: [] });

// TOML values for -c overrides (Codex parses the value part as TOML).
// A TOML string for -c: JSON's escapes are TOML's, so it goes as it is (a script or a pattern keeps its backslashes).
const tstr = (s: unknown): string => JSON.stringify(String(s));
// A path: forward slashes work everywhere and read easier on the command line.
const tpath = (s: unknown): string => tstr(String(s).replace(/\\/g, '/'));
const ttable = (o: Record<string, unknown>): string =>
  `{${Object.entries(o)
    .map(([k, v]) => `${/^[A-Za-z0-9_-]+$/.test(k) ? k : JSON.stringify(k)}=${JSON.stringify(String(v))}`)
    .join(',')}}`;

// The interactive terminal has no first message to carry the agent brief (see run()), so it goes
// in a file and Codex's developer instructions point there. Only a short path goes on the command line.
export function terminalPromptFile(agent: Agent, systemPrompt: string, tag = 'terminal'): string {
  const file = path.join(ensureDir(dataPath('runtime', agent.id)), `${tag}-codex-instructions.md`);
  fs.writeFileSync(file, systemPrompt);
  return file;
}

// Codex passes variables on from its own environment to MCP servers (env_vars, env_http_headers) since about 0.136.
const secretsInEnv = (version: string | null | undefined): boolean => {
  const m = /(\d+)\.(\d+)/.exec(version || '');
  return !!m && (Number(m[1]) > 0 || Number(m[2]) >= 136);
};

// Names that say how programs run, or which account Codex uses. An MCP server's value for one is only that server's:
// in Codex's own environment it would change Codex, and the commands it runs would miss theirs. (A key among them goes
// under a name of ours, and the server is started through mcp-start, which gives it its own name back.)
const SYSTEM_NAME =
  /^(path|pathext|home|homedrive|homepath|userprofile|user|username|logname|shell|comspec|systemroot|systemdrive|windir|(local)?appdata|programdata|programfiles.*|temp|tmp|tmpdir|pwd|term|lang|lc_.*|tz|xdg_.*|(https?|all|no|ftp)_proxy|ssl_cert_.*|node_.*|python.*|ld_.*|dyld_.*|rust_.*|codex_.*|openai_.*)$/i;

/** Codex's arguments, and the variables its environment needs (the MCP servers' keys). */
export function codexLaunch(
  agent: Agent,
  {
    runId = '',
    interactive = false,
    promptFile = '',
    version = status().version,
  }: { runId?: string; interactive?: boolean; promptFile?: string; version?: string | null } = {},
): { args: string[]; env: Record<string, string> } {
  const env: Record<string, string> = {};
  const args: string[] = interactive ? [] : ['exec', '--json', '--skip-git-repo-check'];
  args.push('-C', workspaceOf(agent));
  if (agent.model) args.push('-m', agent.model);
  const effort = effortFor('codex', agent.effort);
  if (effort) args.push('-c', `model_reasoning_effort=${tstr(effort)}`);
  if (promptFile)
    args.push(
      '-c',
      `developer_instructions=${tstr(`Your agent instructions are in ${String(promptFile).replace(/\\/g, '/')}. Read that file before anything else and follow it for this whole session.`)}`,
    );
  // The dashboard's own tools. Its token stays off the command line, where any program on this computer could
  // read it: the bridge reads it from the data folder (made here if it isn't there yet).
  internalToken();
  const bridge = {
    DASH_PORT: String(PORT),
    DASH_DATA: dataPath(),
    DASH_AGENT: agent.id,
    DASH_PROJECT: activeProject().id,
    ...(runId ? { DASH_RUN: runId } : {}),
  };
  args.push('-c', `mcp_servers.dashboard.command=${tpath(process.execPath)}`);
  args.push('-c', `mcp_servers.dashboard.args=[${tpath(BRIDGE_SCRIPT)}]`);
  args.push('-c', `mcp_servers.dashboard.env=${ttable(bridge)}`);
  args.push('-c', 'mcp_servers.dashboard.tool_timeout_sec=3600');
  // The agent's MCP servers. Their keys (env, headers) go in Codex's own environment when it can pass them on
  // from there, named on the command line instead of written out; the commands it runs don't see them.
  const servers = listServers();
  const byEnv = secretsInEnv(version);
  const hidden: string[] = [];
  const taken = new Map<string, string>();
  // puts a value in Codex's environment under a name of ours
  const underOurName = (name: string, i: number, value: string): string => {
    // (names like work-mail / work_mail / Work_Mail fold to one variable: count up until it's free)
    const base = `ATHENA_MCP_SECRET_${name.replace(/-/g, '_').toUpperCase()}_${i}`;
    let key = base;
    for (let n = 2; key in env || taken.has(key); n++) key = `${base}_${n}`;
    taken.set(key, value);
    env[key] = value;
    hidden.push(key);
    return key;
  };
  for (const name of agent.mcpServers || []) {
    const cfg = servers[name];
    if (!cfg || cfg.enabled === false || !/^[\w-]+$/.test(name)) continue;
    if (cfg.type === 'stdio') {
      // (one that is already set to the same value is passed on as it is, and stays for the commands too)
      const all = Object.entries(cfg.env || {});
      const own = all.filter(([k, v]) => SYSTEM_NAME.test(k) && process.env[k] !== String(v));
      const keys = byEnv ? own.filter(([k, v]) => isSecretVar(k, String(v))) : [];
      const start = keys.length ? startable(name, cfg) : null;
      if (keys.length && !start) continue;
      // what it passes on by other names, and what is written out
      const ours = keys.map(([k, v], i) => [k, underOurName(name, i, String(v))] as const);
      const plain = own.filter((e) => !keys.includes(e));
      const vars = all.filter((e) => !own.includes(e));
      // (a variable is passed on by its own name: two servers that want different values for one name keep theirs on the command line)
      const clash = vars.some(
        ([k, v]) => !/^[A-Za-z_][A-Za-z0-9_]*$/.test(k) || (taken.has(k) && taken.get(k) !== String(v)),
      );
      const passed = ours.map(([, key]) => key);
      let written = [...vars, ...plain];
      if (byEnv && !clash) {
        written = plain;
        for (const [k, v] of vars) {
          taken.set(k, String(v));
          if (process.env[k] === String(v)) continue;
          env[k] = String(v);
          hidden.push(k);
        }
        passed.unshift(...vars.map(([k]) => k));
      }
      if (start) {
        const given = ours.map(([k, key]) => `${k}=${key}`);
        const line = [START_SCRIPT, workspaceOf(agent), ...given, '--', start.command, ...start.args];
        args.push('-c', `mcp_servers.${name}.command=${tpath(process.execPath)}`);
        args.push('-c', `mcp_servers.${name}.args=[${line.map(tstr).join(',')}]`);
        // (in the app's folder: Bun reads settings where it starts, and the agent writes in its own)
        args.push('-c', `mcp_servers.${name}.cwd=${tpath(path.dirname(START_SCRIPT))}`);
      } else {
        args.push('-c', `mcp_servers.${name}.command=${tpath(cfg.command)}`);
        args.push('-c', `mcp_servers.${name}.args=[${(cfg.args || []).map(tstr).join(',')}]`);
      }
      if (passed.length)
        args.push('-c', `mcp_servers.${name}.env_vars=[${passed.map((k) => JSON.stringify(k)).join(',')}]`);
      if (written.length) args.push('-c', `mcp_servers.${name}.env=${ttable(Object.fromEntries(written))}`);
    } else {
      args.push('-c', `mcp_servers.${name}.url=${tstr(cfg.url)}`);
      const headers = Object.entries(cfg.headers || {});
      if (byEnv && headers.length) {
        const named = Object.fromEntries(headers.map(([h, v], i) => [h, underOurName(name, i, String(v))]));
        args.push('-c', `mcp_servers.${name}.env_http_headers=${ttable(named)}`);
      } else if (headers.length) args.push('-c', `mcp_servers.${name}.http_headers=${ttable(cfg.headers || {})}`);
    }
  }
  if (hidden.length)
    args.push('-c', `shell_environment_policy.exclude=[${hidden.map((k) => JSON.stringify(k)).join(',')}]`);
  // autonomy → Codex sandbox
  const mode = agent.autonomy || 'auto';
  // the Brain only reads files, whatever it may do with its own tools
  if (agent.id === BRAIN_ID) args.push('-s', 'read-only');
  else if (mode === 'full') args.push('--dangerously-bypass-approvals-and-sandbox');
  // --approve-for-me already means the workspace-write sandbox, and Codex refuses it alongside -s
  else if (mode === 'auto') {
    args.push(...(interactive ? ['-s', 'workspace-write'] : ['--approve-for-me']));
    // an agent that builds the Station's scene may write its folder (every change there is kept). --add-dir adds
    // to the writable roots in the user's config.toml, where -c sandbox_workspace_write.writable_roots replaced them
    if (buildsScenes(agent)) args.push('--add-dir', sceneDir(activeProject()));
  } else args.push('-s', 'read-only');
  return { args, env };
}

export function codexArgs(
  agent: Agent,
  opts: { runId?: string; interactive?: boolean; promptFile?: string; version?: string | null } = {},
): string[] {
  return codexLaunch(agent, opts).args;
}

/** What Codex itself said went wrong. Its stderr only when it never got going: later on that is also where its MCP
 *  servers' troubles go (a refused token of theirs isn't Codex's login). */
export const codexError = (error: string, stderr: string, begun: boolean): string => error || (begun ? '' : stderr);
export const NOT_SIGNED_IN = /\b401\b|unauthorized|not (logged|signed) in|\blog ?in\b/i;

export async function run({
  agent,
  chat,
  text,
  signal,
  onEvent,
  systemPrompt,
  runId,
  heard,
}: EngineRunArgs): Promise<EngineResult> {
  if (!which('codex'))
    throw new NotSent(
      'OpenAI Codex is not installed. Install it in Settings > General (or run: npm install -g @openai/codex), then sign in with "codex login".',
    );
  const { args, env } = codexLaunch(agent, { runId, version: (await checkedStatus()).version });
  // (Stop may have come while the version was looked up: nothing has started yet)
  if (signal.aborted) throw new NotSent('Stopped.');
  if (chat.sessionId) args.push('resume', chat.sessionId, '-');
  else args.push('-');
  // Codex keeps its own system prompt; the agent brief goes with the first message.
  const prompt = chat.sessionId ? text : `<agent-instructions>\n${systemPrompt}\n</agent-instructions>\n\n${text}`;
  const child = spawnCommand('codex', args, {
    cwd: workspaceOf(agent),
    stdio: ['pipe', 'pipe', 'pipe'],
    env: { ...process.env, ...env },
  });
  const onAbort = () => killTree(child);
  signal.addEventListener('abort', onAbort);
  if (signal.aborted) onAbort();
  let buf = '';
  let stderr = '';
  let answer = '';
  let lastError = '';
  let turnFailed = false;
  // (cast: TypeScript can't see the callback below set it)
  let usage = null as CodexUsage | null;

  let begun = false;
  // the session it was asked to go on with, and whether it began another one instead (it names its session first, and
  // one it goes on with keeps its id): that one knows nothing of the chat so far
  const asked = chat.sessionId;
  let another = false;
  const handle = (ev: CodexEvent) => {
    if (another) return;
    if (asked && ev.type === 'thread.started' && ev.thread_id && ev.thread_id !== asked) {
      another = true;
      killTree(child);
      return;
    }
    if (ev.type !== 'error') begun = true;
    // (turn.started, and warnings, can come before the message is kept; a thought, a step or a failed turn come after)
    if ((ev.type?.startsWith('item.') && ev.item?.type !== 'error') || ev.type === 'turn.failed') heard?.();
    if (ev.type === 'thread.started' && ev.thread_id) chat.sessionId = ev.thread_id;
    else if (ev.type === 'turn.completed') usage = ev.usage || null;
    else if (ev.type === 'turn.failed') {
      turnFailed = true;
      lastError = ev.error?.message || 'Codex failed.';
    } else if (ev.type === 'error') {
      lastError = ev.message || lastError;
      if (/Reconnecting/.test(ev.message || '')) onEvent({ kind: 'status', text: ev.message!.slice(0, 120) });
    } else if (ev.type === 'item.started' || ev.type === 'item.completed') {
      const it = ev.item || ({} as CodexItem);
      const done = ev.type === 'item.completed';
      if (it.type === 'agent_message' && done) {
        const t = it.text || '';
        onEvent({ kind: 'text', text: (answer ? '\n\n' : '') + t });
        answer += (answer ? '\n\n' : '') + t;
      } else if (it.type === 'reasoning' && done) onEvent({ kind: 'status', text: 'Thinking…' });
      else if (it.type === 'command_execution') {
        if (!done) onEvent({ kind: 'tool', id: it.id, name: 'Bash', args: { command: it.command } });
        else
          onEvent({
            kind: 'tool_result',
            id: it.id,
            text: String(it.aggregated_output ?? '').slice(0, 20000),
            isError: it.exit_code != null && it.exit_code !== 0,
          });
      } else if (it.type === 'mcp_tool_call') {
        const name = (it.server === 'dashboard' ? it.tool : `${it.server}__${it.tool}`) as string;
        if (!done) onEvent({ kind: 'tool', id: it.id, name, args: it.arguments || {} });
        else {
          // an MCP result ({ content: [...] }): its text, and its images shown under the tool call
          const content = (it.result as { content?: unknown } | null)?.content;
          const { text, images } = Array.isArray(content)
            ? splitContent(content)
            : { text: JSON.stringify(it.result ?? it.error ?? ''), images: [] };
          const taskResult = it.server === 'dashboard' && ['TaskCreate', 'TaskUpdate'].includes(it.tool || '');
          onEvent({
            kind: 'tool_result',
            id: it.id,
            text: taskResult ? text : text.slice(0, 20000),
            isError: !!it.error || it.status === 'failed',
            ...(images.length ? { images } : {}),
          });
        }
      } else if (it.type === 'file_change') {
        const files = (it.changes || []).map((c) => c.path).join(', ');
        if (!done) onEvent({ kind: 'tool', id: it.id, name: 'Edit', args: { file_path: files } });
        else onEvent({ kind: 'tool_result', id: it.id, text: `Changed: ${files}` });
      } else if (it.type === 'web_search') {
        if (!done) onEvent({ kind: 'tool', id: it.id, name: 'WebSearch', args: { query: it.query } });
        else onEvent({ kind: 'tool_result', id: it.id, text: it.query || '' });
      } else if (it.type === 'error' && done) onEvent({ kind: 'status', text: String(it.message || '').slice(0, 140) });
    }
  };

  // stdio is all 'pipe' above, so these streams exist.
  child.stdout!.setEncoding('utf8');
  child.stderr!.setEncoding('utf8');
  child.stdin!.on('error', () => {});
  child.stdout!.on('data', (d: string) => {
    buf += d;
    let nl;
    while ((nl = buf.indexOf('\n')) !== -1) {
      const line = buf.slice(0, nl).trim();
      buf = buf.slice(nl + 1);
      if (!line.startsWith('{')) continue;
      try {
        handle(JSON.parse(line) as CodexEvent);
      } catch {
        /* skip */
      }
    }
  });
  child.stderr!.on('data', (d: string) => {
    if (stderr.length < 100_000) stderr += d;
  });
  child.stdin!.end(prompt);
  const code = await new Promise<number | null>((resolve) => {
    child.on('close', resolve);
    child.on('error', (e) => {
      stderr += e.message;
      resolve(-1);
    });
  });
  if (buf.trim().startsWith('{')) {
    try {
      handle(JSON.parse(buf.trim()) as CodexEvent);
    } catch {
      /* partial */
    }
  }
  signal.removeEventListener('abort', onAbort);
  if (signal.aborted) throw new Error('Stopped.');
  if (another) {
    chat.sessionId = null;
    chat.reseed = true;
    throw new SessionGone(`Codex no longer has this conversation (${asked}).`);
  }
  // A failed turn is a failure even when it said something first ("I'll look at the files"): that is not its answer.
  if (!answer || turnFailed || code !== 0) {
    const msg =
      lastError ||
      `Codex exited (${code}) ${answer ? 'before it finished' : 'without an answer'}.${stderr ? `\n${stderr.trim().slice(-1200)}` : ''}`;
    const own = codexError(lastError, stderr, begun);
    // A resumed session that no longer exists: a new one, with the chat so far.
    if (!begun && chat.sessionId && /no rollout found|(thread|conversation|session) not found/i.test(own)) {
      chat.sessionId = null;
      chat.reseed = true;
      throw new SessionGone(msg);
    }
    if (NOT_SIGNED_IN.test(own))
      throw new Error('Codex is not signed in. Open Settings > General > OpenAI Codex > Sign in (runs "codex login").');
    throw new Error(msg);
  }
  return { text: answer, tokens: usage ? (usage.input_tokens || 0) + (usage.output_tokens || 0) : 0 };
}
