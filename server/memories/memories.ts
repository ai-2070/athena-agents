// Vector memory (docs/internal/plans/MEM0_MEMORY_2026-11-19.md): agents, teams and the Brain keep many small
// facts and find the ones that matter. Everything else calls this: the tools, the Brain, the API and (later) recall
// and capture. Records (records.ts) are the truth; the index (sqlite.ts) and the model (embed.ts) only help find them.
// Off by default, per project; while it's off nothing is recalled, kept, offered or loaded. The memories stay.
import { activeProject, agents, listProjects, log, workflows } from '../store.ts';
import { uid } from '../util.ts';
import { BRAIN_ID } from '../brainmcp.ts';
import { updateProject } from '../projects.ts';
import { agentMemoryMode, isMemoryCategory, teamOfOwner, teamOwner } from '../../shared/memories.ts';
import { embed, embedderStatus, warmEmbedder } from './embed.ts';
import { hasSecret, looksLikeInstructions } from './filters.ts';
import {
  BRAIN_OWNER,
  RECORDS_MAX,
  isLive,
  isOwner,
  listOwners,
  ownerName,
  readRecords,
  textHash,
  tidyText,
  writeRecords,
} from './records.ts';
import { searchMemories, wordMatch } from './search.ts';
import { startReading } from './marks.ts';
import type { MemoryHit, SearchOptions } from './search.ts';
import {
  closeIndex,
  indexStatus,
  markIndexStale,
  openIndex,
  rebuildIndex,
  syncRecords,
  vectorSearch,
} from './sqlite.ts';
import type { Agent, MemoryCategory, MemoryListing, MemoryRecord, VectorMemoryStatus } from '../../shared/types.ts';

export type { MemoryHit };
export { BRAIN_OWNER, ownerName, isOwner };

/** Above this similarity a new memory can be the same fact as an old one: the old one is refreshed instead. */
const SAME_FACT = 0.95;

// To the model "port 8080" and "port 8081", or "tabs over spaces" and "spaces over tabs", are nearly the same, so the
// words decide: the same ones in the same order, apart from little words and where the sentence starts ("In
// TypeScript, …" or "… in TypeScript"). Keeping a fact twice costs a line; taking a new one for an old one loses it.
const LITTLE = new Set(['a', 'an', 'the', 'is', 'are', 'am', 'be', 'also', 'that']);
const factWords = (text: string): string[] =>
  text
    .toLowerCase()
    .split(/\s+/)
    .map((w) => w.replace(/^[("'“‘[]+|[.,;:!?)"'”’\]]+$/g, ''))
    .filter((w) => w && !LITTLE.has(w));
export function sameFact(a: string, b: string): boolean {
  const x = factWords(a);
  const y = factWords(b);
  return x.length === y.length && (!x.length || x.some((_, from) => y.every((w, i) => w === x[(from + i) % x.length])));
}

const fail = (message: string, status = 400) => Object.assign(new Error(message), { status });
const pidOf = (pid?: string): string => pid || activeProject().id;
const projectOf = (pid?: string) => (pid ? listProjects().find((p) => p.id === pid) : null) ?? activeProject();

// ---------- on or off ----------
/** The project's switch (Settings › Vector memory). */
export const projectMemoryOn = (pid?: string): boolean => projectOf(pid).vectorMemory === true;

/** Is vector memory on for this agent's runs here? The one place that answers it (turns, tools, capture, page). */
export function vectorMemoryOn(agent: Pick<Agent, 'id'> & Partial<Pick<Agent, 'engine' | 'vectorMemory'>>): boolean {
  if (!projectMemoryOn()) return false;
  if (agent.id === BRAIN_ID) return true;
  // stand-ins (workflows, outside MCP clients) aren't agents here, and have no memory
  if (agent.id.startsWith('_')) return false;
  const stored = agents.get(agent.id);
  if (!stored) return false;
  return agentMemoryMode(stored) === 'auto';
}

/** The owners an agent may read: its own and those of the teams it is in now. */
export function readableOwners(agentId: string): string[] {
  if (agentId === BRAIN_ID) return [BRAIN_OWNER];
  return [agentId, ...teamsOf(agentId).map(teamOwner)];
}

/** The teams an agent is a member of now. */
export function teamsOf(agentId: string): string[] {
  return workflows
    .list()
    .filter((t) => (t.members || []).includes(agentId))
    .map((t) => t.id);
}

// ---------- reading ----------
/** A page of an owner's memories, newest first. Works while the switch is off (it only reads the records). */
export function listMemories(
  owner: string,
  {
    query = '',
    offset = 0,
    limit = 50,
    show = 'live',
    pid,
  }: { query?: string; offset?: number; limit?: number; show?: 'live' | 'replaced' | 'removed'; pid?: string } = {},
): MemoryListing {
  if (!isOwner(owner)) throw fail('Not a memory owner.');
  const all = readRecords(owner, pid);
  const pick =
    show === 'removed'
      ? all.filter((r) => !!r.removedAt)
      : show === 'replaced'
        ? all.filter((r) => !!r.supersededBy && !r.removedAt)
        : all.filter(isLive);
  const newest = [...pick].sort((a, b) => b.updatedAt - a.updatedAt);
  const found = query.trim() ? wordMatch(newest, query, newest.length).map((h) => h.record) : newest;
  const start = Math.max(0, Math.floor(offset));
  return {
    owner,
    name: ownerName(owner, pid),
    records: found.slice(start, start + Math.max(1, Math.min(200, Math.floor(limit)))),
    total: found.length,
    live: all.filter(isLive).length,
  };
}

/** One memory, live or not. */
export function getMemory(owner: string, id: string, pid?: string): MemoryRecord {
  if (!isOwner(owner)) throw fail('Not a memory owner.');
  const r = readRecords(owner, pid).find((x) => x.id === id);
  if (!r) throw fail('That memory isn’t there any more.', 404);
  return r;
}

/** Search these owners' live memories (the tools, the Brain, recall). Empty while the project's switch is off. */
export async function recallMemories(owners: string[], query: string, opts: SearchOptions = {}): Promise<MemoryHit[]> {
  if (!projectMemoryOn(opts.pid)) return [];
  return searchMemories(owners.filter(isOwner), query, opts);
}

/** A memory as one line for a model: "[preference] text (id, 3 Nov 2026)". */
export function memoryLine(r: MemoryRecord): string {
  const date = new Date(r.updatedAt).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
  return `[${r.category}] ${r.text} (${r.id}, ${date})`;
}

// ---------- writing ----------
/** After records change: the index takes them now while vector memory is on; otherwise it checks them again before
 *  it is next used (it isn't opened for them, but one may be open from before the switch went off). */
async function toIndex(pid: string, records: MemoryRecord[], vectors?: Map<string, Float32Array>): Promise<void> {
  if (projectMemoryOn(pid)) await syncRecords(pid, records, vectors);
  else markIndexStale(pid);
}

export interface SaveOptions {
  by: MemoryRecord['by'];
  category?: MemoryCategory | string;
  about?: MemoryRecord['about'];
  source?: MemoryRecord['source'];
  /** records this new fact replaces (they are kept, marked as replaced) */
  replaces?: string[];
  pid?: string;
  /** checked for instructions too (what agents and chats give; what you type yourself isn't) */
  untrusted?: boolean;
}

export interface Saved {
  record: MemoryRecord;
  /** added: a new memory; same: it was there already (refreshed) */
  status: 'added' | 'same';
}

/** Keep one fact. Refuses secrets (and, from agents and chats, instructions); the same fact twice is kept once. */
export async function saveMemory(owner: string, text: unknown, opts: SaveOptions): Promise<Saved> {
  if (!isOwner(owner)) throw fail('Not a memory owner.');
  const pid = pidOf(opts.pid);
  const clean = tidyText(text);
  if (!clean) throw fail('Nothing to remember: the memory is empty.');
  if (hasSecret(clean)) throw fail('That looks like it holds a key, token or password. Memories never keep secrets.');
  if (opts.untrusted && looksLikeInstructions(clean))
    throw fail('That reads like instructions, not a fact, so it wasn’t kept.');
  const records = readRecords(owner, pid);
  const hash = textHash(clean);
  const now = Date.now();
  const same = records.find((r) => isLive(r) && r.hash === hash);
  if (same) return { record: refresh(owner, records, same.id, now, pid), status: 'same' };
  // the same fact said a little differently: a live memory close in meaning, with the same words (when it's on, and the model and index are
  // there; while it's off nothing is loaded, and the index catches up when it opens)
  const on = projectMemoryOn(pid);
  const vector = on ? ((await embed([clean], 'passage', 30_000))?.[0] ?? null) : null;
  if (vector) {
    const index = await openIndex(pid);
    // (a correction close to the fact it replaces is still kept: the old one is marked replaced below)
    const near = (index ? vectorSearch(index, [owner], vector, 5) : []).find(
      (n) =>
        n.score >= SAME_FACT &&
        !opts.replaces?.includes(n.id) &&
        records.some((r) => r.id === n.id && isLive(r) && sameFact(r.text, clean)),
    );
    if (near) return { record: refresh(owner, readRecords(owner, pid), near.id, Date.now(), pid), status: 'same' };
  }
  const fresh = readRecords(owner, pid);
  // (the same fact saved meanwhile, by capture or another agent, while this one waited for the model)
  const meanwhile = fresh.find((r) => isLive(r) && r.hash === hash);
  if (meanwhile) return { record: refresh(owner, fresh, meanwhile.id, Date.now(), pid), status: 'same' };
  const room = makeRoom(fresh);
  if (room.length >= RECORDS_MAX)
    throw fail(`This memory is full (${RECORDS_MAX.toLocaleString('en-US')}). Forget some on its page first.`);
  const record: MemoryRecord = {
    id: uid('m'),
    owner,
    text: clean,
    category: isMemoryCategory(opts.category) ? opts.category : 'other',
    by: opts.by,
    hash,
    createdAt: now,
    updatedAt: now,
    ...(opts.about ? { about: opts.about } : {}),
    ...(opts.source ? { source: opts.source } : {}),
  };
  const replaced = new Set(opts.replaces ?? []);
  const next = room.map((r) =>
    replaced.has(r.id) && isLive(r) ? { ...r, supersededBy: record.id, updatedAt: now } : r,
  );
  next.push(record);
  writeRecords(owner, next, pid);
  const vectors = new Map<string, Float32Array>();
  if (vector) vectors.set(record.id, vector);
  await toIndex(pid, [record, ...next.filter((r) => r.supersededBy === record.id)], vectors);
  return { record, status: 'added' };
}

// A full memory drops forgotten records first, then the oldest replaced ones.
function makeRoom(records: MemoryRecord[]): MemoryRecord[] {
  if (records.length < RECORDS_MAX) return records;
  const drop = new Set(
    records
      .filter((r) => !isLive(r))
      .sort((a, b) => Number(!!b.removedAt) - Number(!!a.removedAt) || a.updatedAt - b.updatedAt)
      .slice(0, records.length - RECORDS_MAX + 1)
      .map((r) => r.id),
  );
  return records.filter((r) => !drop.has(r.id));
}

function refresh(owner: string, records: MemoryRecord[], id: string, now: number, pid: string): MemoryRecord {
  let out: MemoryRecord | undefined;
  const next = records.map((r) => (r.id === id ? (out = { ...r, updatedAt: now }) : r));
  writeRecords(owner, next, pid);
  if (out) void toIndex(pid, [out]).catch(() => {});
  return out ?? records.find((r) => r.id === id)!;
}

function change(
  owner: string,
  id: string,
  fn: (r: MemoryRecord) => MemoryRecord,
  pid?: string,
): { record: MemoryRecord; records: MemoryRecord[] } {
  if (!isOwner(owner)) throw fail('Not a memory owner.');
  const records = readRecords(owner, pid);
  const at = records.findIndex((r) => r.id === id);
  if (at < 0) throw fail('That memory isn’t there any more.', 404);
  const record = fn(records[at]);
  records[at] = record;
  return { record, records: writeRecords(owner, records, pid) };
}

/** Change a memory's text or category (you, on the page). */
export async function editMemory(
  owner: string,
  id: string,
  patch: { text?: string; category?: string },
  pid?: string,
): Promise<MemoryRecord> {
  const p = pidOf(pid);
  const text = patch.text === undefined ? undefined : tidyText(patch.text);
  if (text !== undefined) {
    if (!text) throw fail('A memory can’t be empty: forget it instead.');
    if (hasSecret(text)) throw fail('That looks like it holds a key, token or password. Memories never keep secrets.');
  }
  const { record } = change(
    owner,
    id,
    (r) => ({
      ...r,
      ...(text !== undefined ? { text, hash: textHash(text) } : {}),
      ...(isMemoryCategory(patch.category) ? { category: patch.category } : {}),
      updatedAt: Date.now(),
    }),
    p,
  );
  const vector = text !== undefined && projectMemoryOn(p) ? (await embed([text], 'passage', 30_000))?.[0] : undefined;
  await toIndex(p, [record], vector ? new Map([[record.id, vector]]) : undefined);
  return record;
}

/** Forget a memory (kept 30 days, so it can be restored). */
export async function forgetMemory(owner: string, id: string, pid?: string): Promise<MemoryRecord> {
  const p = pidOf(pid);
  const { record } = change(owner, id, (r) => ({ ...r, removedAt: Date.now() }), p);
  await toIndex(p, [record]);
  return record;
}

/** Bring back a forgotten or replaced memory. */
export async function restoreMemory(owner: string, id: string, pid?: string): Promise<MemoryRecord> {
  const p = pidOf(pid);
  const { record } = change(
    owner,
    id,
    ({ removedAt: _r, supersededBy: _s, ...r }) => ({ ...r, updatedAt: Date.now() }),
    p,
  );
  await toIndex(p, [record]);
  return record;
}

/** A fact that should be in every chat: added to the owner's MEMORY.md (an agent's or the Brain's), and forgotten
 *  here (it can still be restored). */
export async function moveToMemoryMd(owner: string, id: string, pid?: string): Promise<MemoryRecord> {
  if (owner.startsWith('team:')) throw fail('A team has no MEMORY.md: only agents and the Brain do.');
  const r = getMemory(owner, id, pid);
  if (!isLive(r)) throw fail('That memory was forgotten or replaced: restore it first.');
  const { addToMemory } = await import('../memory.ts');
  addToMemory(owner, r.text, pid);
  return forgetMemory(owner, id, pid);
}

/** Forget all of an owner's memories (each can still be restored for 30 days). */
export async function clearMemories(owner: string, pid?: string): Promise<number> {
  if (!isOwner(owner)) throw fail('Not a memory owner.');
  const p = pidOf(pid);
  const now = Date.now();
  let n = 0;
  const next = readRecords(owner, p).map((r) => (isLive(r) ? (n++, { ...r, removedAt: now }) : r));
  if (!n) return 0;
  writeRecords(owner, next, p);
  log('memory', `Forgot all ${n} memories of ${ownerName(owner, p)}`);
  await toIndex(
    p,
    next.filter((r) => r.removedAt === now),
  );
  return n;
}

/** Count recalls (the page shows "used 4 times"). */
export function markRecalled(owner: string, ids: string[], pid?: string): void {
  if (!ids.length || !isOwner(owner)) return;
  const want = new Set(ids);
  const now = Date.now();
  const records = readRecords(owner, pid);
  if (!records.some((r) => want.has(r.id))) return;
  writeRecords(
    owner,
    records.map((r) => (want.has(r.id) ? { ...r, recalledAt: now, recalls: (r.recalls || 0) + 1 } : r)),
    pid,
  );
}

// ---------- the project's switch and status ----------
/** What Settings shows. Loads nothing while the switch is off. */
export async function vectorMemoryStatus(pid?: string): Promise<VectorMemoryStatus> {
  const p = pidOf(pid);
  const on = projectMemoryOn(p);
  if (on) await openIndex(p);
  const owners = listOwners(p)
    .map((owner) => ({ owner, name: ownerName(owner, p), live: readRecords(owner, p).filter(isLive).length }))
    .filter((o) => o.live > 0);
  return { on, embedder: embedderStatus(), index: indexStatus(p), owners };
}

/** Turn vector memory on or off for a project. On: the index opens and the model starts loading. */
export async function setProjectMemory(on: boolean, pid?: string): Promise<VectorMemoryStatus> {
  const p = pidOf(pid);
  if (projectMemoryOn(p) !== on) {
    const project = updateProject(p, { vectorMemory: on });
    log('memory', `Turned vector memory ${on ? 'on' : 'off'} in "${project.name}"`);
    // (capture never reads what was said while it was off)
    if (on) startReading(p);
  }
  if (on) {
    warmEmbedder();
    await openIndex(p);
  } else closeIndex(p);
  return vectorMemoryStatus(p);
}

/** Make the index again from the records (Settings › Rebuild). */
export async function rebuildMemoryIndex(pid?: string): Promise<VectorMemoryStatus> {
  const p = pidOf(pid);
  if (!projectMemoryOn(p)) throw fail('Turn vector memory on first.');
  await rebuildIndex(p);
  return vectorMemoryStatus(p);
}

/** A team owner's team still exists (a deleted team's memories stay until you clear them). */
export const teamExists = (owner: string): boolean => {
  const team = teamOfOwner(owner);
  return !!team && !!workflows.get(team);
};
