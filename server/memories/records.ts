// Vector memory's records: the source of truth (the search index, sqlite.ts, is made from them). One JSON file per
// owner, under data/projects/<id>/vector-memory/: agents/<agent id>.json, teams/<team id>.json and brain.json.
// (A team's owner is "team:<id>", which can't be a file name on Windows.) Written whole, through a temp file, and
// never through a link out of the data folder.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { activeProject, agents, emit, log, workflows, withProject, listProjects } from '../store.ts';
import { dataPath, noLinksBelow, stripBom, writeJSON } from '../util.ts';
import { MEMORY_TEXT_MAX, isMemoryCategory, teamOfOwner } from '../../shared/memories.ts';
import type { MemoryRecord } from '../../shared/types.ts';

export const BRAIN_OWNER = 'brain';
/** The most records one owner keeps (forgotten and replaced ones count until they are purged). */
export const RECORDS_MAX = 5000;
/** Forgotten records are purged after this long. */
export const FORGOTTEN_KEEP_MS = 30 * 24 * 3600_000;

const ID = /^[\w.-]{1,80}$/;
const pidOf = (pid?: string): string => pid || activeProject().id;

/** data/projects/<id>/vector-memory */
export const recordsRoot = (pid?: string): string => dataPath('projects', pidOf(pid), 'vector-memory');

/** A valid owner: an agent id, "team:<id>" or "brain". */
export function isOwner(owner: unknown): owner is string {
  if (typeof owner !== 'string') return false;
  if (owner === BRAIN_OWNER) return true;
  const id = teamOfOwner(owner) ?? owner;
  return ID.test(id) && !id.startsWith('.');
}

/** The owner an agents/<name>.json file is for: an agent's id, never the Brain's or a team's. */
export function agentOwnerOf(name: string): string | null {
  return isOwner(name) && name !== BRAIN_OWNER && !teamOfOwner(name) ? name : null;
}

function fileOf(owner: string, pid?: string): string {
  if (!isOwner(owner)) throw Object.assign(new Error('Not a memory owner.'), { status: 400 });
  const root = recordsRoot(pid);
  if (owner === BRAIN_OWNER) return path.join(root, 'brain.json');
  const team = teamOfOwner(owner);
  return team ? path.join(root, 'teams', `${team}.json`) : path.join(root, 'agents', `${owner}.json`);
}

/** Whose memories they are, for the page. */
export function ownerName(owner: string, pid?: string): string {
  if (owner === BRAIN_OWNER) return 'The Brain';
  const look = () => {
    const team = teamOfOwner(owner);
    if (team) return workflows.get(team)?.name || `(deleted team ${team})`;
    return agents.get(owner)?.name || `(deleted agent ${owner})`;
  };
  const p = pid ? listProjects().find((x) => x.id === pid) : null;
  return p ? withProject(p, look) : look();
}

/** One line, spaces tidied, cut to the limit. */
export const tidyText = (text: unknown): string =>
  String(text ?? '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, MEMORY_TEXT_MAX)
    // (never half an emoji where the cut falls inside one)
    .replace(/[\uD800-\uDBFF]$/, '');

/** The same fact, written slightly differently (case, spaces, a full stop), hashes the same. */
export function textHash(text: string): string {
  const norm = text
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .replace(/[\s.!?;,:]+$/, '')
    .trim();
  return crypto.createHash('sha256').update(norm).digest('hex').slice(0, 32);
}

const num = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) ? v : undefined);
const str = (v: unknown, max = 200): string | undefined => (typeof v === 'string' ? v.slice(0, max) : undefined);

/** A record read from disk, a backup or a project folder, checked and trimmed; null when it isn't one. */
export function cleanRecord(raw: unknown, owner: string): MemoryRecord | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const text = tidyText(r.text);
  if (typeof r.id !== 'string' || !ID.test(r.id) || !text) return null;
  const createdAt = num(r.createdAt) ?? 0;
  const out: MemoryRecord = {
    id: r.id,
    owner,
    text,
    category: isMemoryCategory(r.category) ? r.category : 'other',
    by: r.by === 'agent' || r.by === 'user' || r.by === 'brain' ? r.by : 'auto',
    hash: textHash(text),
    createdAt,
    updatedAt: num(r.updatedAt) ?? createdAt,
  };
  if (r.about === 'user' || r.about === 'assistant') out.about = r.about;
  if (r.source && typeof r.source === 'object') {
    const s = r.source as Record<string, unknown>;
    const source: NonNullable<MemoryRecord['source']> = {};
    for (const k of ['chatId', 'teamId', 'conversationId', 'via'] as const) {
      const v = str(s[k]);
      if (v) source[k] = v;
    }
    if (Array.isArray(s.itemIds))
      source.itemIds = s.itemIds.filter((x): x is string => typeof x === 'string').slice(0, 50);
    if (Object.keys(source).length) out.source = source;
  }
  const superseded = str(r.supersededBy, 80);
  if (superseded && ID.test(superseded)) out.supersededBy = superseded;
  for (const k of ['removedAt', 'recalledAt', 'recalls'] as const) {
    const v = num(r[k]);
    if (v !== undefined) out[k] = v;
  }
  return out;
}

/** Live: not replaced and not forgotten (only live ones are searched and recalled). */
export const isLive = (r: MemoryRecord): boolean => !r.supersededBy && !r.removedAt;

/** An owner's records, oldest first. */
export function readRecords(owner: string, pid?: string): MemoryRecord[] {
  const file = fileOf(owner, pid);
  try {
    const st = fs.lstatSync(file);
    if (!st.isFile() || !noLinksBelow(dataPath(), file)) return [];
  } catch {
    return [];
  }
  // (a file that can't be read now throws: answering [] would let the next save write an empty list over it)
  const text = fs.readFileSync(file, 'utf8');
  let raw: unknown;
  try {
    raw = JSON.parse(stripBom(text));
  } catch {
    raw = null;
  }
  if (!Array.isArray(raw)) {
    setAside(owner, file);
    return [];
  }
  const seen = new Set<string>();
  const out: MemoryRecord[] = [];
  for (const item of raw) {
    const r = cleanRecord(item, owner);
    if (!r || seen.has(r.id)) continue;
    seen.add(r.id);
    out.push(r);
  }
  return out;
}

// A records file that isn't a list of records (broken, or changed by hand) is kept beside it under another name, so
// the next save starts a new one without writing over what was there.
function setAside(owner: string, file: string): void {
  const aside = `${file}.broken-${Date.now()}`;
  try {
    fs.renameSync(file, aside);
  } catch (e) {
    // (another read set it aside just now)
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return;
    throw new Error(`The memory file of ${owner} can’t be read (${e instanceof Error ? e.message : String(e)}).`);
  }
  log('memory', `The memory file of ${owner} couldn’t be read, so it was kept aside as ${path.basename(aside)}.`);
}

/** Replace an owner's records (forgotten ones past their time are purged). Tells open tabs. */
export function writeRecords(owner: string, records: MemoryRecord[], pid?: string): MemoryRecord[] {
  const file = fileOf(owner, pid);
  const linked = () => new Error('The memory file or a folder it is in is a link; not writing through it.');
  if (!noLinksBelow(dataPath(), file)) throw linked();
  const cutoff = Date.now() - FORGOTTEN_KEEP_MS;
  const kept = records.filter((r) => !r.removedAt || r.removedAt > cutoff);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  if (!noLinksBelow(dataPath(), file)) throw linked();
  try {
    if (fs.lstatSync(file).isSymbolicLink()) throw linked();
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e;
  }
  writeJSON(file, kept, { whole: true });
  emit('memories', { owner, project: pidOf(pid) });
  return kept;
}

/** Every owner that has a records file in the project. */
export function listOwners(pid?: string): string[] {
  const root = recordsRoot(pid);
  const owners: string[] = [];
  const names = (dir: string) => {
    try {
      return fs
        .readdirSync(dir, { withFileTypes: true })
        .filter((d) => d.isFile() && d.name.endsWith('.json'))
        .map((d) => d.name.slice(0, -5));
    } catch {
      return [];
    }
  };
  if (names(root).includes('brain')) owners.push(BRAIN_OWNER);
  for (const id of names(path.join(root, 'agents'))) if (isOwner(id)) owners.push(id);
  for (const id of names(path.join(root, 'teams'))) if (isOwner(`team:${id}`)) owners.push(`team:${id}`);
  return owners;
}

/** Puts records from elsewhere (a project folder, a backup) into a project as they are; false when none fit. */
export function putRecords(pid: string, owner: string, raw: unknown): boolean {
  if (!isOwner(owner) || !Array.isArray(raw)) return false;
  const records = raw.map((r) => cleanRecord(r, owner)).filter((r): r is MemoryRecord => !!r);
  if (!records.length) return false;
  writeRecords(owner, records.slice(-RECORDS_MAX), pid);
  return true;
}
