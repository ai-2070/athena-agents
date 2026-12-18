// Vector memory's search index: one SQLite file per project (data/projects/<id>/vector-memory-index/index.db),
// made from the records (records.ts), so it can always be thrown away and made again. Keywords: an FTS5 table.
// Vectors: float32 blobs, compared exactly in JS (a few milliseconds for 10,000 memories: no approximate index).
// node:sqlite is a node: module, so it runs under Bun in the app and under Node in the tests, with no native module.
// Only live records are in it. Opened the first time a project with vector memory on needs it; each time it opens
// it is brought in line with the records, and vectors that are missing (or from another model) are made in the
// background.
import fs from 'node:fs';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { activeProject, log } from '../store.ts';
import { dataPath, noLinksBelow } from '../util.ts';
import { embed, embedder, embedderId } from './embed.ts';
import { isLive, listOwners, readRecords } from './records.ts';
import type { MemoryRecord, VectorMemoryStatus } from '../../shared/types.ts';

const SCHEMA = '1';
const BATCH = 32;

export interface OwnerVectors {
  ids: string[];
  data: Float32Array;
  dims: number;
}
export interface ProjectIndex {
  pid: string;
  db: DatabaseSync;
  /** each owner's vectors, read once and dropped when the owner's memories change */
  vectors: Map<string, OwnerVectors>;
  filling: Promise<void> | null;
  progress: { done: number; total: number } | null;
  /** records changed without it (vector memory was off, or a restore put files in): checked again before use */
  stale: boolean;
}

const indexes = new Map<string, ProjectIndex>();
const opening = new Map<string, Promise<ProjectIndex | null>>();
/** why a project's index can't open (search falls back to the records) */
const broken = new Map<string, string>();

export const indexFile = (pid: string): string => dataPath('projects', pid, 'vector-memory-index', 'index.db');

type Sqlite = typeof import('node:sqlite');
let sqlite: Promise<Sqlite> | null = null;

function create(db: DatabaseSync): void {
  db.exec('PRAGMA journal_mode = WAL');
  db.exec('PRAGMA busy_timeout = 2000');
  db.exec(`CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS memories (
  id TEXT PRIMARY KEY, owner TEXT NOT NULL, category TEXT NOT NULL, hash TEXT NOT NULL,
  updatedAt REAL NOT NULL, vector BLOB
);
CREATE INDEX IF NOT EXISTS memories_owner ON memories (owner);
CREATE VIRTUAL TABLE IF NOT EXISTS memories_text USING fts5 (text, id UNINDEXED, tokenize = 'porter unicode61');`);
}

const meta = (db: DatabaseSync, key: string): string | null => {
  const row = db.prepare('SELECT value FROM meta WHERE key = ?').get(key);
  return row && typeof row.value === 'string' ? row.value : null;
};
const setMeta = (db: DatabaseSync, key: string, value: string): void => {
  db.prepare('INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(
    key,
    value,
  );
};

function tx(db: DatabaseSync, fn: () => void): void {
  db.exec('BEGIN');
  try {
    fn();
    db.exec('COMMIT');
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
}

const blob = (v: Float32Array): Uint8Array => new Uint8Array(v.buffer, v.byteOffset, v.byteLength);
// (copied: a blob's bytes needn't sit on a 4-byte boundary)
const floats = (b: Uint8Array): Float32Array =>
  new Float32Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer);

/** The project's index, opened (and brought in line with the records) if it isn't yet; null when it can't open. */
export function openIndex(pid: string = activeProject().id): Promise<ProjectIndex | null> {
  const open = indexes.get(pid);
  if (open) {
    if (open.stale) {
      open.stale = false;
      reconcile(open);
      fill(open);
    }
    return Promise.resolve(open);
  }
  let p = opening.get(pid);
  if (!p) {
    p = start(pid).finally(() => opening.delete(pid));
    opening.set(pid, p);
  }
  return p;
}

async function start(pid: string): Promise<ProjectIndex | null> {
  const file = indexFile(pid);
  try {
    sqlite ??= import('node:sqlite');
    const { DatabaseSync } = await sqlite;
    if (!noLinksBelow(dataPath(), file)) throw new Error('its folder is a link');
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const open = (): DatabaseSync => {
      const db = new DatabaseSync(file);
      try {
        create(db);
      } catch (e) {
        // (closed before anything else: Windows can't remove a file that is still open)
        db.close();
        throw e;
      }
      return db;
    };
    let db: DatabaseSync;
    try {
      db = open();
    } catch {
      // a broken file: it is only an index, so it is made again from the records
      remove(file);
      db = open();
    }
    if (meta(db, 'schema') !== SCHEMA) {
      db.exec('DELETE FROM memories; DELETE FROM memories_text;');
      setMeta(db, 'schema', SCHEMA);
    }
    const index: ProjectIndex = { pid, db, vectors: new Map(), filling: null, progress: null, stale: false };
    indexes.set(pid, index);
    broken.delete(pid);
    reconcile(index);
    fill(index);
    return index;
  } catch (e) {
    broken.set(pid, `The search index couldn’t open (${e instanceof Error ? e.message : String(e)}).`);
    return null;
  }
}

function remove(file: string): void {
  for (const f of [file, `${file}-wal`, `${file}-shm`]) fs.rmSync(f, { force: true });
}

// The index holds exactly the live records: missing or changed ones go in, others come out.
function reconcile(index: ProjectIndex): void {
  const { db } = index;
  const have = new Map<string, number>();
  for (const row of db.prepare('SELECT id, updatedAt FROM memories').all())
    if (typeof row.id === 'string') have.set(row.id, Number(row.updatedAt));
  const live: MemoryRecord[] = [];
  for (const owner of listOwners(index.pid)) for (const r of readRecords(owner, index.pid)) if (isLive(r)) live.push(r);
  const keep = new Set(live.map((r) => r.id));
  const changed = live.filter((r) => have.get(r.id) !== r.updatedAt);
  const gone = [...have.keys()].filter((id) => !keep.has(id));
  if (!changed.length && !gone.length) return;
  tx(db, () => {
    for (const id of gone) drop(db, id);
    for (const r of changed) put(db, r, null);
  });
  index.vectors.clear();
}

function drop(db: DatabaseSync, id: string): void {
  db.prepare('DELETE FROM memories WHERE id = ?').run(id);
  db.prepare('DELETE FROM memories_text WHERE id = ?').run(id);
}

function put(db: DatabaseSync, r: MemoryRecord, vector: Float32Array | null): void {
  // (the same text keeps the vector it has: a refreshed or recategorised memory isn't embedded again)
  const old = vector ? undefined : db.prepare('SELECT hash, vector FROM memories WHERE id = ?').get(r.id);
  const kept = old && old.hash === r.hash && old.vector instanceof Uint8Array ? old.vector : null;
  drop(db, r.id);
  db.prepare('INSERT INTO memories (id, owner, category, hash, updatedAt, vector) VALUES (?, ?, ?, ?, ?, ?)').run(
    r.id,
    r.owner,
    r.category,
    r.hash,
    r.updatedAt,
    vector ? blob(vector) : kept,
  );
  db.prepare('INSERT INTO memories_text (text, id) VALUES (?, ?)').run(r.text, r.id);
}

/** After records change: live ones go in (with their vectors when known), others come out. */
export async function syncRecords(
  pid: string,
  records: MemoryRecord[],
  vectors: Map<string, Float32Array> = new Map(),
): Promise<void> {
  const index = await openIndex(pid);
  // (closed meanwhile: it is brought in line with the records when it opens again)
  if (!index || indexes.get(pid) !== index) return;
  // (vectors that came with a save are the loaded model's: the index says so, if it didn't know yet)
  const model = embedderId();
  if (vectors.size && model && !meta(index.db, 'model')) setMeta(index.db, 'model', model);
  tx(index.db, () => {
    for (const r of records) {
      if (isLive(r)) put(index.db, r, vectors.get(r.id) ?? null);
      else drop(index.db, r.id);
    }
  });
  for (const r of records) index.vectors.delete(r.owner);
  fill(index);
}

// Makes the vectors that are missing (new rows saved while the model rested, or every row after a model change).
function fill(index: ProjectIndex): void {
  if (index.filling) return;
  index.filling = (async () => {
    const e = await embedder(60_000);
    if (!e) return;
    if (meta(index.db, 'model') !== e.id) {
      index.db.exec('UPDATE memories SET vector = NULL');
      setMeta(index.db, 'model', e.id);
      index.vectors.clear();
    }
    const total = Number(index.db.prepare('SELECT count(*) AS n FROM memories WHERE vector IS NULL').get()?.n ?? 0);
    if (!total) return;
    index.progress = { done: 0, total };
    for (;;) {
      if (indexes.get(index.pid) !== index) return;
      const rows = index.db
        .prepare(
          'SELECT m.id AS id, m.owner AS owner, m.hash AS hash, t.text AS text FROM memories m JOIN memories_text t ON t.id = m.id WHERE m.vector IS NULL LIMIT ?',
        )
        .all(BATCH);
      if (!rows.length) return;
      const texts = rows.map((r) => String(r.text ?? ''));
      const out = await embed(texts, 'passage', 30_000);
      if (!out || indexes.get(index.pid) !== index) return;
      // (only where the text is still the one embedded: a memory edited meanwhile has its own vector, or is taken
      // again, with its new text, in the next batch)
      tx(index.db, () => {
        rows.forEach((r, i) => {
          index.db
            .prepare('UPDATE memories SET vector = ? WHERE id = ? AND hash = ? AND vector IS NULL')
            .run(blob(out[i]), String(r.id), String(r.hash));
        });
      });
      for (const r of rows) index.vectors.delete(String(r.owner));
      index.progress = { done: Math.min(total, index.progress.done + rows.length), total };
    }
  })()
    .catch(() => {})
    .finally(() => {
      index.filling = null;
      index.progress = null;
    });
}

function ownerVectors(index: ProjectIndex, owner: string): OwnerVectors | null {
  const cached = index.vectors.get(owner);
  if (cached) return cached;
  const rows = index.db.prepare('SELECT id, vector FROM memories WHERE owner = ? AND vector IS NOT NULL').all(owner);
  if (!rows.length) return null;
  const first = rows[0].vector;
  if (!(first instanceof Uint8Array)) return null;
  const dims = first.byteLength / 4;
  const ids: string[] = [];
  const data = new Float32Array(rows.length * dims);
  for (const row of rows) {
    if (!(row.vector instanceof Uint8Array) || row.vector.byteLength !== dims * 4) continue;
    data.set(floats(row.vector), ids.length * dims);
    ids.push(String(row.id));
  }
  const v = { ids, data: data.subarray(0, ids.length * dims), dims };
  index.vectors.set(owner, v);
  return v;
}

/** The closest live memories of these owners to a query vector (exact cosine: the vectors are normalised). */
export function vectorSearch(
  index: ProjectIndex,
  owners: string[],
  query: Float32Array,
  limit: number,
): { id: string; score: number }[] {
  const hits: { id: string; score: number }[] = [];
  for (const owner of owners) {
    const v = ownerVectors(index, owner);
    if (!v || v.dims !== query.length) continue;
    for (let r = 0; r < v.ids.length; r++) {
      let s = 0;
      const at = r * v.dims;
      for (let j = 0; j < v.dims; j++) s += v.data[at + j] * query[j];
      hits.push({ id: v.ids[r], score: s });
    }
  }
  return hits.sort((a, b) => b.score - a.score).slice(0, limit);
}

// Words that say nothing about which memory is meant.
const STOP = new Set(
  'a an and are as at be but by can could did do does for from had has have how i if in into is it its me my no not of on or our so that the their them then there these they this to us was we were what when where which who why will with would you your about any all also just like more most much should some than very'.split(
    ' ',
  ),
);

/** The words of a query that say which memory is meant (at most 16). */
export const queryWords = (text: string): string[] =>
  [...new Set(text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [])]
    .filter((w) => w.length > 1 && !STOP.has(w))
    .slice(0, 16);

/** The query for FTS5: each word quoted, so text from a chat is never read as FTS5 syntax. */
export function keywordQuery(text: string): string | null {
  const words = queryWords(text);
  return words.length ? words.map((w) => `"${w}"`).join(' OR ') : null;
}

/** The best keyword matches among these owners' live memories, best first. */
export function keywordSearch(
  index: ProjectIndex,
  owners: string[],
  text: string,
  limit: number,
): { id: string; score: number }[] {
  const q = keywordQuery(text);
  if (!q || !owners.length) return [];
  const rows = index.db
    .prepare(
      `SELECT memories_text.id AS id, bm25(memories_text) AS score FROM memories_text
       JOIN memories m ON m.id = memories_text.id
       WHERE memories_text MATCH ? AND m.owner IN (${owners.map(() => '?').join(', ')})
       ORDER BY score LIMIT ?`,
    )
    .all(q, ...owners, limit);
  // (bm25 is lower for better matches)
  return rows.map((r) => ({ id: String(r.id), score: -Number(r.score) }));
}

/** For Settings: rows, how far a rebuild is, or why it can't open. Opens nothing. */
export function indexStatus(pid: string): VectorMemoryStatus['index'] {
  const reason = broken.get(pid);
  if (reason) return { ready: false, rows: 0, reason };
  const index = indexes.get(pid);
  if (!index) return { ready: false, rows: 0 };
  const rows = Number(index.db.prepare('SELECT count(*) AS n FROM memories').get()?.n ?? 0);
  return { ready: true, rows, ...(index.progress ? { rebuilding: { ...index.progress } } : {}) };
}

/** Throws the index away and makes it again from the records (vectors in the background). */
export async function rebuildIndex(pid: string): Promise<void> {
  closeIndex(pid);
  broken.delete(pid);
  remove(indexFile(pid));
  await openIndex(pid);
}

/** The project's records changed without its index (vector memory was off, or a restore put files in): an open
 *  index is brought in line with them before it is next used. */
export function markIndexStale(pid: string): void {
  const index = indexes.get(pid);
  if (index) index.stale = true;
}

/** A search on this index threw. Closed meanwhile: nothing to do. Still open: it is broken (a damaged file, a disk
 *  error), so it is closed and Settings says why; it opens again (made anew if its file is damaged) when next needed. */
export function indexFailed(index: ProjectIndex, e: unknown): void {
  if (indexes.get(index.pid) !== index) return;
  closeIndex(index.pid);
  const why = e instanceof Error ? e.message : String(e);
  broken.set(index.pid, `The search index failed (${why}); searches use words only until it opens again.`);
  log('error', `Vector memory's search index failed: ${why}`);
}

/** Closes the project's index (before its data folder is replaced or removed: Windows locks open files). */
export function closeIndex(pid: string): void {
  const index = indexes.get(pid);
  if (!index) return;
  indexes.delete(pid);
  try {
    index.db.close();
  } catch {
    /* already closed */
  }
}

/** Closes every index (the server is stopping, or a test is done). */
export function closeAllIndexes(): void {
  for (const pid of [...indexes.keys()]) closeIndex(pid);
}
