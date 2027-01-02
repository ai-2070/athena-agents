// How far capture (capture.ts) has read each chat and team thread: the time of the newest message it read. Times,
// not places in the list: New chat empties a thread under the same id, a past conversation can be swapped in, and a
// chat loses steer items, so a place would skip new messages or read old ones again. Derived state, kept beside the
// index and never in backups.
import { dataPath, readJSON, writeJSON } from '../util.ts';

/** When vector memory was last turned on in the project: nothing said before it is ever read. */
const ON = '_on';

// (capture-marks.json: the first version kept places, in capture.json)
const file = (pid: string) => dataPath('projects', pid, 'vector-memory-index', 'capture-marks.json');

export const readMarks = (pid: string): Record<string, number> => {
  const raw = readJSON<Record<string, unknown>>(file(pid), {});
  const out: Record<string, number> = {};
  for (const [k, v] of Object.entries(raw)) if (typeof v === 'number' && Number.isFinite(v)) out[k] = v;
  return out;
};

/** Moves marks forward, never back: a capture that ends late can't make what was read since (or skipped while it was
 *  off) be read again. */
export function setMarks(pid: string, marks: [string, number][]): void {
  if (!marks.length) return;
  const all = readMarks(pid);
  for (const [key, at] of marks) all[key] = Math.max(all[key] ?? at, at);
  writeJSON(file(pid), all, { damaged: 'aside' });
}

/** A source's mark, if it has one (never before vector memory was turned on). */
export function markOf(pid: string, key: string): number | undefined {
  const marks = readMarks(pid);
  const at = marks[key];
  return at === undefined ? undefined : Math.max(at, marks[ON] ?? 0);
}

/** Where reading a source starts: after its mark, or after first() for a source not read before; never before vector
 *  memory was turned on. */
export function readFrom(pid: string, key: string, first: () => number): number {
  const marks = readMarks(pid);
  return Math.max(marks[key] ?? first(), marks[ON] ?? 0);
}

/** Vector memory was turned on: what was said while it was off is never read. */
export function startReading(pid: string, at: number = Date.now()): void {
  setMarks(pid, [[ON, at]]);
}
