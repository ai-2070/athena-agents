// Hermes engine: one `hermes chat` run per message (stream-json), resuming the Hermes session.
// Hermes brings its own tools, memory and skills from the chosen profile.
import { which, spawnCommand, killTree, run as runCmd } from '../util.ts';
import { workspaceOf } from '../tools.ts';
import { effortFor } from '../../shared/effort.ts';
import type { Agent, EngineStatus, HermesProfile } from '../../shared/types.ts';
import type { EngineRunArgs, EngineResult } from './index.ts';
import { BRAIN_ID } from '../brainmcp.ts';
import { NotSent, SessionGone } from './cli.ts';

/** A row of `hermes profile list`. */
export type { HermesProfile } from '../../shared/types.ts';

/** One line of `hermes chat --format stream-json` (only the fields used here). */
interface HermesMsg {
  type?: string;
  session_id?: string;
  model?: string;
  text?: string;
  id?: string;
  tool_call_id?: string;
  output?: unknown;
  result?: unknown;
  error?: unknown;
  name?: string;
  tool?: string;
  args?: Record<string, unknown>;
  arguments?: Record<string, unknown>;
  input?: Record<string, unknown>;
  message?: string;
  exit_code?: number;
  tokens?: { total?: number };
}

let profilesCache: { at: number; list: HermesProfile[] } = { at: 0, list: [] };
export async function listProfiles(): Promise<HermesProfile[]> {
  if (Date.now() - profilesCache.at < 60_000) return profilesCache.list;
  if (!which('hermes')) return [];
  const r = await runCmd('hermes', ['profile', 'list'], { timeout: 60000 });
  const list: HermesProfile[] = [];
  for (const line of r.stdout.split(/\r?\n/)) {
    const m = /^\s*[◆*]?\s*([A-Za-z0-9][\w.-]*)\s+(\S+)\s+(running|stopped|\S+)/.exec(line);
    if (m && m[1] !== 'Profile') list.push({ name: m[1], model: m[2], gateway: m[3], isDefault: /^\s*◆/.test(line) });
  }
  profilesCache = { at: Date.now(), list };
  return list;
}

export function status(): EngineStatus['hermes'] {
  return { installed: !!which('hermes'), path: which('hermes') };
}

/** Hermes's own toolsets the Brain may use: ones that only look things up. Names Hermes doesn't know are skipped. */
export const BRAIN_HERMES_TOOLSETS = 'web,vision,session_search,todo';

export function hermesArgs(agent: Agent, { interactive = false }: { interactive?: boolean } = {}): string[] {
  const args: string[] = [];
  if (agent.hermesProfile && agent.hermesProfile !== 'default') args.push('-p', agent.hermesProfile);
  args.push('chat');
  if (!interactive) args.push('--query-file', '-', '--format', 'stream-json');
  if (agent.model) args.push('-m', agent.model);
  const effort = effortFor('hermes', agent.effort);
  if (effort) args.push('--reasoning', effort);
  // (never for the Brain: it hands work to agents, and its own tools ask for themselves)
  if (agent.autonomy === 'full' && agent.id !== BRAIN_ID) args.push('--yolo');
  // the Brain only reads: none of Hermes's own terminal, file or code tools (its file tools also write)
  if (agent.id === BRAIN_ID) args.push('-t', BRAIN_HERMES_TOOLSETS);
  return args;
}

export async function run({ agent, chat, text, signal, onEvent, systemPrompt }: EngineRunArgs): Promise<EngineResult> {
  if (!which('hermes')) throw new NotSent('Hermes is not installed (the `hermes` command was not found).');
  const args = hermesArgs(agent);
  if (chat.sessionId) args.push('--resume', chat.sessionId, '--no-restore-cwd');
  // Hermes keeps its own system prompt; our agent brief is sent with the first message.
  const query = chat.sessionId ? text : `${systemPrompt}\n\n---\n\n${text}`;
  const child = spawnCommand('hermes', args, {
    cwd: workspaceOf(agent),
    stdio: ['pipe', 'pipe', 'pipe'],
    env: { ...process.env, PYTHONIOENCODING: 'utf-8' },
  });
  const onAbort = () => killTree(child);
  signal.addEventListener('abort', onAbort);
  if (signal.aborted) onAbort();
  let buf = '';
  let stderr = '';
  // what it printed that isn't one of its JSON lines
  let said = '';
  // (cast: TypeScript can't see the callback below set it)
  let result = null as HermesMsg | null;
  let toolN = 0;

  const asked = chat.sessionId;
  const handle = (msg: HermesMsg) => {
    if (msg.session_id) chat.sessionId = msg.session_id;
    if (msg.type === 'system' && msg.model) onEvent({ kind: 'model', model: msg.model });
    if (msg.type === 'text' && msg.text) onEvent({ kind: 'text', text: msg.text });
    else if (msg.type === 'result') result = msg;
    else if (/tool/.test(msg.type || '')) {
      const id = msg.id || msg.tool_call_id || `h${++toolN}`;
      if (/result|output|end/.test(msg.type!))
        onEvent({
          kind: 'tool_result',
          id: msg.tool_call_id || msg.id || `h${toolN}`,
          text: String(msg.output ?? msg.result ?? msg.text ?? ''),
          isError: !!msg.error,
        });
      else
        onEvent({
          kind: 'tool',
          id,
          name: msg.name || msg.tool || 'tool',
          args: msg.args || msg.arguments || msg.input || {},
        });
    } else if (msg.type === 'status' || msg.type === 'progress')
      onEvent({ kind: 'status', text: msg.text || msg.message || '' });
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
      if (!line.startsWith('{')) {
        if (said.length < 20_000) said += `${line}\n`;
        continue;
      }
      try {
        handle(JSON.parse(line) as HermesMsg);
      } catch {
        /* skip */
      }
    }
  });
  child.stderr!.on('data', (d: string) => {
    if (stderr.length < 200_000) stderr += d;
  });
  child.stdin!.end(query);
  const code = await new Promise<number | null>((resolve) => {
    child.on('close', resolve);
    child.on('error', (e) => {
      stderr += e.message;
      resolve(-1);
    });
  });
  const rest = buf.trim();
  if (rest.startsWith('{')) {
    try {
      handle(JSON.parse(rest) as HermesMsg);
    } catch {
      /* partial line */
    }
  }
  signal.removeEventListener('abort', onAbort);
  if (signal.aborted) throw new Error('Stopped.');
  // A resumed session that no longer exists: a new one, with the chat so far.
  if (
    asked &&
    (!result || !!result.exit_code) &&
    /session not found|no session found/i.test(said + stderr + (result?.text ?? ''))
  ) {
    chat.sessionId = null;
    chat.reseed = true;
    throw new SessionGone(`Hermes no longer has this conversation (${asked}).`);
  }
  if (!result)
    throw new Error(`Hermes exited (${code}) without an answer.${stderr ? `\n${stderr.trim().slice(-1500)}` : ''}`);
  if (result.exit_code && result.exit_code !== 0)
    throw new Error(result.text || `Hermes failed (exit ${result.exit_code}).`);
  return { text: result.text || '', tokens: result.tokens?.total || 0 };
}
