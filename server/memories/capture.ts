// Capture: after turns, what is worth remembering is kept (one model call on the Brain's model, extract.ts). Turns
// wait 60 s for more, then each owner's new messages since its mark (marks.ts) are read once: compaction or a retry
// never sends them again. At most one extraction per owner per 5 minutes and 60 model calls per project a day (past
// that, what waits goes the next day); a failure goes back in line up to 3 times.
//   An agent's own chats (app, gateway, and Tasks board work unless its "Learn from Tasks board work" is off) go to
//   its memory; a team session's turn goes to the team's (read from the team thread, a private copy's to the real
//   team); the Brain's turns to the Brain's.
//   Never: routines and timed loops, a routine's message in a team thread and the turns answering it, quiet replies,
//   turns where the agent kept something itself (memory_save, memory_add), turns cut short by Stop, tool output,
//   stand-ins, and whatever vector memory is off for (a chat's mark moves past turns taken while it is off for the
//   agent, and nothing said before the project's switch was last turned on is read).
import { activeProject, agents, bus, chats, listProjects, log, withProject } from '../store.ts';
import { BRAIN_ID } from '../brainmcp.ts';
import { getTeam, getThread } from '../teams.ts';
import { privateTeamRecord } from '../private-conversations.ts';
import { teamOwner } from '../../shared/memories.ts';
import { BRAIN_OWNER, isLive, readRecords } from './records.ts';
import { ownerName, projectMemoryOn, recallMemories, saveMemory, vectorMemoryOn } from './memories.ts';
import { extractionSystem, extractionUser, parseExtraction } from './extract.ts';
import type { CaptureMessage } from './extract.ts';
import { userPart } from './recall.ts';
import { markOf, readFrom, setMarks } from './marks.ts';
import type { ChatItem, MemoryRecord, RunEvent, TeamMessage } from '../../shared/types.ts';

export const CAPTURE_DELAY_MS = 60_000;
const OWNER_GAP_MS = 5 * 60_000;
const PER_DAY = 60;
const TRIES = 3;
/** Tools that mean the agent kept what mattered itself. */
const KEPT_ITSELF = new Set(['memory_save', 'memory_add', 'memory_write']);
// (the dashboard's own tools, whatever the engine calls them: Claude Code and Codex strip the server's name, OpenCode
// keeps it as dashboard_<tool>)
const toolName = (name: string): string => name.replace(/^(mcp__dashboard__|dashboard__?)/, '');

/** Where new messages are read from: an agent's (or the Brain's) chat, or a team thread. */
type Source = { kind: 'chat'; agentId: string; chatId: string } | { kind: 'team'; threadId: string };
const keyOf = (s: Source): string => (s.kind === 'chat' ? `chat:${s.agentId}/${s.chatId}` : `team:${s.threadId}`);

interface Pending {
  pid: string;
  owner: string;
  sources: Map<string, Source>;
  timer: ReturnType<typeof setTimeout> | null;
  tries: number;
  busy: Promise<number> | null;
}
const pending = new Map<string, Pending>();
const lastRun = new Map<string, number>();
const daily = new Map<string, { day: string; n: number }>();
const today = () => new Date().toISOString().slice(0, 10);

// ---------- marks: the time of the newest message read in each source (marks.ts) ----------
const tsOf = (x: { ts?: number }): number => x.ts ?? 0;
const newest = (list: { ts?: number }[], floor: number): number => list.reduce((m, x) => Math.max(m, tsOf(x)), floor);

// The items of the turn that just ended start here: its message, and the team messages imported just before it.
function turnStart(items: ChatItem[]): number {
  let at = items.findLastIndex((i) => i.type === 'user' && !i.teamMessageId);
  if (at < 0) return items.length;
  while (at > 0 && items[at - 1].type === 'user' && (items[at - 1] as { teamMessageId?: string }).teamMessageId) at--;
  return at;
}

// A chat's first mark: just before the turn that just ended (older chats are never read back).
const chatStart = (items: ChatItem[]): number => {
  const first = items[turnStart(items)];
  return first ? tsOf(first) - 1 : newest(items, Date.now());
};
// A team thread's first mark: six messages back, so its first turn is read with what led to it.
const teamStart = (messages: TeamMessage[]): number => (messages.length > 6 ? tsOf(messages[messages.length - 7]) : 0);

/** A run ended (inside its project). Queue whatever its turn may teach. */
export function noteTurn(agentId: string, chatId: string): void {
  if (!projectMemoryOn()) return;
  const pid = activeProject().id;
  const brain = agentId === BRAIN_ID;
  const agent = brain ? null : agents.get(agentId);
  if (!brain && !agent) return;
  const chat = chats.get(agentId, chatId);
  if (!chat) return;
  const team = chat.teamId ? realTeam(chat.teamId) : null;
  if (chat.teamId) {
    // a team session's turn is the team's: read from its thread (a member with vector memory off adds nothing, and
    // what it says there is left out when the thread is read: readTeam)
    if (!team || (agent && !vectorMemoryOn(agent))) return;
    enqueue(pid, teamOwner(team), { kind: 'team', threadId: chat.teamId }, () =>
      teamStart(getThread(chat.teamId!, 10_000).messages),
    );
    return;
  }
  const source: Source = { kind: 'chat', agentId, chatId };
  // off for this agent, or Tasks board work it was set not to learn from (teams and the Brain always do): its mark
  // moves past this turn, so turning it back on never reads what was said meanwhile
  const off = agent && !vectorMemoryOn(agent);
  const boardOff = agent && chat.conversationId?.startsWith('board-') && agent.learnFromTasks === false;
  if (off || boardOff) {
    const key = keyOf(source);
    if (markOf(pid, key) !== undefined) setMarks(pid, [[key, newest(chat.items, Date.now())]]);
    return;
  }
  enqueue(pid, brain ? BRAIN_OWNER : agentId, source, () => chatStart(chat.items));
}

// A private copy of a team's thread (a gateway's, a board task's) belongs to the real team.
function realTeam(threadId: string): string | null {
  const id = threadId.startsWith('private-team-') ? privateTeamRecord(threadId)?.target.id : threadId;
  return id && getTeam(id) ? id : null;
}

function enqueue(pid: string, owner: string, source: Source, firstMark: () => number): void {
  const key = keyOf(source);
  // (the first turn seen in a source starts its mark: older chats are never read back)
  if (markOf(pid, key) === undefined) setMarks(pid, [[key, firstMark()]]);
  const id = `${pid}/${owner}`;
  const p = pending.get(id) || { pid, owner, sources: new Map(), timer: null, tries: 0, busy: null };
  pending.set(id, p);
  p.sources.set(key, source);
  schedule(p, CAPTURE_DELAY_MS);
}

function schedule(p: Pending, ms: number): void {
  if (p.timer) clearTimeout(p.timer);
  const gap = (lastRun.get(`${p.pid}/${p.owner}`) ?? 0) + OWNER_GAP_MS - Date.now();
  p.timer = setTimeout(() => void flush(p), Math.max(ms, gap));
  p.timer.unref?.();
}

/** Run every capture waiting in a project now, without the wait (tests). How many memories were kept. */
export async function flushMemoryCapture(pid: string = activeProject().id): Promise<number> {
  let n = 0;
  for (const p of [...pending.values()].filter((x) => x.pid === pid)) n += await flush(p);
  return n;
}

async function flush(p: Pending): Promise<number> {
  if (p.timer) clearTimeout(p.timer);
  p.timer = null;
  while (p.busy) await p.busy;
  if (!p.sources.size) return 0;
  const project = listProjects().find((x) => x.id === p.pid);
  if (!project) return (pending.delete(`${p.pid}/${p.owner}`), 0);
  // the day's model calls are used up: what waits goes the next day
  if (dailyLeft(p.pid) <= 0) return (schedule(p, untilTomorrow()), 0);
  const sources = [...p.sources.values()];
  p.sources.clear();
  lastRun.set(`${p.pid}/${p.owner}`, Date.now());
  const run = withProject(project, () => capture(p.pid, p.owner, sources)).then(
    (n) => {
      p.tries = 0;
      if (n !== LIMITED) return n;
      for (const s of sources) if (!p.sources.has(keyOf(s))) p.sources.set(keyOf(s), s);
      schedule(p, untilTomorrow());
      return 0;
    },
    (e: unknown) => {
      // back in line, a few times; then those messages are left (their marks were not moved)
      if (++p.tries < TRIES) {
        for (const s of sources) p.sources.set(keyOf(s), s);
        schedule(p, CAPTURE_DELAY_MS);
      } else p.tries = 0;
      log('error', `Vector memory couldn't keep what ${ownerName(p.owner, p.pid)} learned: ${(e as Error).message}`);
      return 0;
    },
  );
  p.busy = run;
  try {
    return await run;
  } finally {
    p.busy = null;
  }
}

// ---------- the daily limit (model calls: a pass that asks nothing doesn't count) ----------
function dailyCount(pid: string): { day: string; n: number } {
  const d = daily.get(pid);
  if (d && d.day === today()) return d;
  const fresh = { day: today(), n: 0 };
  daily.set(pid, fresh);
  return fresh;
}
const dailyLeft = (pid: string): number => PER_DAY - dailyCount(pid).n;
// (the day is UTC's, as today() is)
const untilTomorrow = (): number => {
  const d = new Date();
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + 1) - d.getTime() + 1000;
};
/** capture() found the day's model calls used up just before it would ask: its sources wait for the next day. */
const LIMITED = -1;

// ---------- reading new messages ----------
interface Read {
  messages: CaptureMessage[];
  /** where each source's mark moves once they are kept */
  marks: [string, number][];
  source: MemoryRecord['source'];
}

function readChat(pid: string, s: Extract<Source, { kind: 'chat' }>): Read | null {
  const chat = chats.get(s.agentId, s.chatId);
  if (!chat) return null;
  const key = keyOf(s);
  const from = readFrom(pid, key, () => chatStart(chat.items));
  const name = s.agentId === BRAIN_ID ? 'The Brain' : agents.get(s.agentId)?.name || 'The agent';
  const messages: CaptureMessage[] = [];
  const fresh = chat.items.filter((i) => tsOf(i) > from);
  for (const turn of turns(fresh)) {
    if (!worthReading(turn)) continue;
    for (const it of turn) {
      if (it.type === 'user' || it.type === 'steer') {
        const text = userPart(s.agentId, it.text).trim();
        if (text) messages.push({ name: it.from || 'The user', role: 'user', text });
      } else if (it.type === 'assistant' && it.text.trim()) messages.push({ name, role: 'agent', text: it.text });
    }
  }
  return {
    messages,
    marks: [[key, newest(fresh, from)]],
    source: { chatId: chat.id, ...(chat.conversationId ? { conversationId: chat.conversationId } : {}) },
  };
}

// A chat's items as turns, each starting at a message to the agent.
function turns(items: ChatItem[]): ChatItem[][] {
  const out: ChatItem[][] = [];
  for (const it of items) {
    const starts = it.type === 'user' && (!out.length || out.at(-1)!.some((x) => x.type !== 'user'));
    if (starts || !out.length) out.push([]);
    out.at(-1)!.push(it);
  }
  return out;
}

// Not a routine's or a timed loop's, not cut short by Stop, and the agent didn't keep something itself.
function worthReading(turn: ChatItem[]): boolean {
  const asked = turn.findLast((i) => i.type === 'user');
  const from = (asked && 'from' in asked ? asked.from : null) || '';
  if (from.startsWith('routine "') || from.startsWith('/loop')) return false;
  if (turn.some((i) => i.type === 'tool' && KEPT_ITSELF.has(toolName(i.name)))) return false;
  if (turn.some((i) => i.type === 'error' && i.stopped)) return false;
  return true;
}

function readTeam(pid: string, s: Extract<Source, { kind: 'team' }>): Read | null {
  const thread = getThread(s.threadId, 10_000);
  const key = keyOf(s);
  const from = readFrom(pid, key, () => teamStart(thread.messages));
  const fresh = thread.messages.filter((m) => tsOf(m) > from);
  const routines = new Set(fresh.filter((m) => m.routine).map((m) => m.id));
  const messages: CaptureMessage[] = [];
  for (const m of fresh) {
    if (m.routine || m.quiet || m.from === 'system' || (m.replyTo && routines.has(m.replyTo))) continue;
    // (a member with vector memory off: what it says is never learned from)
    if (offMember(m.from)) continue;
    if (!m.text.trim()) continue;
    messages.push({ name: speaker(m), role: m.from === 'user' ? 'user' : 'agent', text: m.text });
  }
  const real = realTeam(s.threadId);
  return { messages, marks: [[key, newest(fresh, from)]], source: real ? { teamId: real } : {} };
}

function offMember(from: string): boolean {
  if (from === 'user' || from === 'brain' || from.startsWith('team:')) return false;
  const agent = agents.get(from);
  return !!agent && !vectorMemoryOn(agent);
}

function speaker(m: TeamMessage): string {
  if (m.from === 'user') return m.sender || 'The user';
  if (m.from === 'brain') return 'The Brain';
  if (m.from.startsWith('team:')) return m.relay ? `${m.relay.byName} (#${m.relay.teamName})` : 'Another team';
  return agents.get(m.from)?.name || m.from;
}

// ---------- the extraction ----------
async function capture(pid: string, owner: string, sources: Source[]): Promise<number> {
  if (!projectMemoryOn(pid)) return 0;
  const reads = sources
    .map((s) => (s.kind === 'chat' ? readChat(pid, s) : readTeam(pid, s)))
    .filter((r): r is Read => !!r);
  const done = () =>
    setMarks(
      pid,
      reads.flatMap((r) => r.marks),
    );
  const messages = reads.flatMap((r) => r.messages);
  // nothing a person said: nothing to learn
  if (!messages.some((m) => m.role === 'user')) return (done(), 0);
  const query = messages
    .map((m) => m.text)
    .join('\n')
    .slice(0, 1000);
  const existing = (await recallMemories([owner], query, { limit: 10, ms: 10_000, minSimilarity: 0.3 })).map(
    (h) => h.record,
  );
  const recent = readRecords(owner, pid)
    .filter((r) => isLive(r) && r.by === 'auto')
    .slice(-10);
  const who = owner === BRAIN_OWNER ? 'the Brain (the project’s overseer)' : describe(owner);
  // (counted only now: a pass that asks the model nothing costs nothing)
  if (dailyLeft(pid) <= 0) return LIMITED;
  dailyCount(pid).n++;
  const { think } = await import('../brain.ts');
  const answer = await think(
    extractionSystem(who, new Date().toISOString().slice(0, 10)),
    extractionUser(existing, recent, messages),
    { timeout: 90_000, maxTokens: 1500 },
  );
  const found = parseExtraction(answer, existing);
  let kept = 0;
  for (const m of found) {
    try {
      const saved = await saveMemory(owner, m.text, {
        by: 'auto',
        category: m.category,
        about: m.about,
        source: reads[0]?.source,
        replaces: m.replaces,
        untrusted: true,
        pid,
      });
      if (saved.status === 'added') kept++;
    } catch {
      /* a secret, instructions, or a full memory: that one is left out */
    }
  }
  done();
  if (kept) log('memory', `Remembered ${kept} new ${kept === 1 ? 'fact' : 'facts'} for ${ownerName(owner, pid)}`);
  return kept;
}

function describe(owner: string): string {
  if (owner.startsWith('team:')) return `the team "${ownerName(owner)}"`;
  const a = agents.get(owner);
  return a ? `the agent ${a.name}${a.specialty ? `, ${a.specialty}` : ''}` : 'an agent';
}

// ---------- start ----------
let started = false;
export function startMemoryCapture(): void {
  if (started) return;
  started = true;
  // (a run's events come from inside its project, so activeProject() there is the run's project)
  bus.on('event', (ev) => {
    if (ev.type !== 'run' || (ev.event as RunEvent | undefined)?.kind !== 'done') return;
    try {
      noteTurn(String(ev.agentId || ''), String(ev.chatId || ''));
    } catch (e) {
      log('error', `Vector memory couldn't note a finished turn: ${(e as Error).message}`);
    }
  });
}

/** For tests: forget what is waiting (timers too). */
export function resetMemoryCapture(): void {
  for (const p of pending.values()) if (p.timer) clearTimeout(p.timer);
  pending.clear();
  lastRun.clear();
  daily.clear();
}
