// The copy of a project in its own folder (<project folder>/.dashboard, written by projectsync.ts): what one holds, and
// whether it can be loaded. A project saves over what is in its folder, so a folder that holds another project's copy
// is looked at here before it becomes a project's.
import fs from 'node:fs';
import path from 'node:path';
import { UnreadableFile, ensureDir, exists, readJSONStrict, realTarget, sameFolder } from './util.ts';
import type { Agent, Automation, ProjectPeek, Routine, SavedProjectSettings, Team } from '../shared/types.ts';

/** <project folder>/.dashboard/project.json */
export interface SavedProjectFile {
  format: number;
  app: string;
  savedAt: number;
  /** brainPath: the folder it was saved from, so folders inside it move with a copy (older saves: missing) */
  project: SavedProjectSettings;
  agents: Agent[];
  teams: Team[];
  routines?: Routine[];
  automations?: Automation[];
  layout: unknown;
  brainChat: unknown;
  tasks?: unknown;
  /** the Tasks board */
  board?: unknown;
}

export const DIR = '.dashboard';
// What a save makes match the project, and so deletes from
const MIRRORED = [
  'agent-pictures',
  'chats',
  'knowledge',
  'memory',
  'past-chats',
  'skills',
  'team-marks',
  'teamchats',
  'vector-memory',
  'versions',
  'world',
];

// Saved data is only read from inside <folder>/.dashboard itself. A link anywhere on the way (the
// .dashboard folder, chats/, an agent's folder or a file) could point at files elsewhere on the PC, so
// this gives the real location when it is inside, else null.
export function savedPath(folder: string, ...parts: string[]): string | null {
  const base = realTarget(folder);
  if (!base) return null;
  const dash = path.join(base, DIR);
  const real = realTarget(path.join(folder, DIR, ...parts));
  return real && (real === dash || real.startsWith(dash + path.sep)) ? real : null;
}

type SavedCopy =
  | { state: 'none' }
  | { state: 'saved'; file: Partial<SavedProjectFile> }
  /** There is one, and it can't be loaded: damaged (a git conflict in it, say), or held by another program. */
  | { state: 'unreadable' };

export function savedCopy(folder: string): SavedCopy {
  const file = savedPath(folder, 'project.json');
  if (!file) return { state: 'none' };
  try {
    const j = readJSONStrict<Partial<SavedProjectFile> | null>(file, null);
    if (j && j.app === 'my-dashboard') return { state: 'saved', file: j };
    if (j !== null) return { state: 'unreadable' };
  } catch (e) {
    if (!(e instanceof UnreadableFile)) throw e;
    return { state: 'unreadable' };
  }
  // (no project.json, or a blank one: chats and files beside it are still a copy)
  const left = MIRRORED.some((name) => {
    const dir = savedPath(folder, name);
    try {
      return !!dir && fs.readdirSync(dir).length > 0;
    } catch {
      return false;
    }
  });
  return { state: left ? 'unreadable' : 'none' };
}

// What a folder holds, if it was saved by the dashboard.
export function peek(folder: string): ProjectPeek | null {
  const copy = savedCopy(folder);
  if (copy.state !== 'saved') return null;
  const j = copy.file;
  return {
    name: j.project?.name || '',
    description: j.project?.description || '',
    agents: (j.agents || []).length,
    teams: (j.teams || []).length,
    savedAt: j.savedAt || 0,
  };
}

/** Refuses a folder whose saved copy can't be loaded: as a project it would be saved over by an empty one. */
export function checkLoadable(folder: string): void {
  if (savedCopy(folder).state !== 'unreadable') return;
  throw Object.assign(
    new Error(
      `The project saved in that folder can't be read: ${path.join(folder, DIR, 'project.json')} is damaged, missing, or open in another program. Fix it or put a good copy in its place, then open the folder again. To start over in this folder, rename its ${DIR} folder first.`,
    ),
    { status: 409 },
  );
}

const sameName = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/** The folder holds a saved copy that isn't this project's (its name and, when given, where it was are others). */
export function savedByAnother(folder: string, name: string, was?: string): boolean {
  const copy = savedCopy(folder);
  if (copy.state === 'none') return false;
  if (copy.state === 'unreadable') return true;
  const from = copy.file.project?.brainPath;
  if (was && typeof from === 'string' && sameFolder(from, was)) return false;
  return !sameName(copy.file.project?.name || '', name);
}

/** Moves the saved copy in a folder out of the way, into the backups of the one that comes: nothing of it is lost.
 *  Gives where it is now. */
export function setCopyAside(folder: string): string {
  const dir = path.join(folder, DIR);
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const moved = `${dir}-${stamp}`;
  fs.renameSync(dir, moved);
  const to = path.join(ensureDir(path.join(dir, 'backups')), `before-${stamp}`);
  try {
    fs.renameSync(moved, to);
    return to;
  } catch {
    return exists(moved) ? moved : to;
  }
}
