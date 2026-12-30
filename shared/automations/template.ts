// The texts an automation writes: "Look into {{task.title}}". Only names that exist can be used: an unknown one is a
// problem when the automation is saved, not an empty space when it runs.
import type { AutomationValue } from '../types.ts';

const NAME = /\{\{\s*([\w.-]+)\s*\}\}/g;

export type TextValues = Record<string, AutomationValue | undefined>;

/** Every name a text uses, each once. */
export const namesIn = (text: string): string[] => [...new Set([...text.matchAll(NAME)].map((m) => m[1]))];

export function valueText(v: AutomationValue | undefined): string {
  if (v === null || v === undefined) return '';
  return Array.isArray(v) ? v.join(', ') : String(v);
}

/** The text with its names filled in. One with no value leaves nothing, and the space or brackets around it go too.
 *  swap: writes a name's place itself (null: as usual). */
export function fillText(text: string, values: TextValues, swap?: (name: string) => string | null): string {
  let left = false;
  const filled = text.replace(NAME, (_all, name: string) => {
    const out = swap?.(name) ?? valueText(values[name]);
    if (!out) left = true;
    // (marks an empty place, so only the space around it is tidied, never your own spacing)
    return out || '\u0000';
  });
  if (!left) return filled.trim();
  return filled
    .replace(/[([]\s*\u0000\s*[)\]]/g, '\u0000')
    .replace(/[ \t]*\u0000(?=[ \t]*([,.:;!?)\n]|$))/g, '')
    .replace(/\u0000[ \t]*/g, '')
    .trim();
}

/** Safe on one line: no line breaks or control characters (a task's title). */
export function oneLine(text: string, max = 200): string {
  // eslint-disable-next-line no-control-regex -- taking them out is the point
  const flat = text.replace(/[\u0000-\u001f\u007f-\u009f\s]+/g, ' ').trim();
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
}
