// A form over something saved, while the Brain, another tab or a button elsewhere changes the same thing: a save sends
// only what you changed here, and what you didn't touch follows what is saved.

const same = (a: unknown, b: unknown): boolean => a === b || JSON.stringify(a) === JSON.stringify(b);
const isNames = (v: unknown): v is string[] => Array.isArray(v) && v.every((x) => typeof x === 'string');

/** The fields of `now` that differ from `was`. A field you emptied is among them, with its empty value. */
export function changedFields<T extends object>(now: T, was: T): Partial<T> {
  const out: Partial<T> = {};
  for (const k of Object.keys(now) as (keyof T)[]) if (!same(now[k], was[k])) out[k] = now[k];
  return out;
}

/** A list changed on both sides: theirs, with what you added and without what you took off. */
export function mergeNames(mine: readonly string[], was: readonly string[], theirs: readonly string[]): string[] {
  const added = mine.filter((x) => !was.includes(x));
  return [...new Set([...theirs.filter((x) => mine.includes(x) || !was.includes(x)), ...added])];
}

/** Your edits (`mine`, made on `was`) put on what is saved now (`theirs`). */
export function rebase<T extends object>(mine: T, was: T, theirs: T): T {
  const out = { ...theirs };
  for (const [k, v] of Object.entries(changedFields(mine, was)) as [keyof T, T[keyof T]][]) {
    const [b, t] = [was[k] ?? [], theirs[k] ?? []];
    out[k] = isNames(v) && isNames(b) && isNames(t) ? (mergeNames(v, b, t) as T[keyof T]) : v;
  }
  return out;
}
