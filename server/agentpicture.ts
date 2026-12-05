// An agent's picture: a PNG, JPG, WebP or GIF shown instead of its emoji (which stays, for text and as the fallback).
// The file is in the project's agent-pictures folder, named after the agent; the agent only records its type and when.
import fs from 'node:fs';
import path from 'node:path';
import { agents, projectData, log } from './store.ts';
import { sniffImage } from './projects.ts';
import { dataPath, ensureDir, exists, isPlainDir, noLinksBelow } from './util.ts';
import type { Agent } from '../shared/types.ts';

// (a GIF isn't shrunk by the page first, so it gets more room than a team's picture)
export const PICTURE_MAX = 5 * 1024 * 1024;
const EXT = ['png', 'jpg', 'webp', 'gif'] as const;
type Ext = (typeof EXT)[number];
const isExt = (e: string): e is Ext => (EXT as readonly string[]).includes(e);

/** Bytes that may be an agent's picture of this type (a backup's too: its file may have been changed by hand). */
export const isPicture = (ext: string, buf: Buffer): boolean => buf.length <= PICTURE_MAX && sniffImage(buf) === ext;

// The folder (and its deleted/ folder) only when no link was planted on the way to it from the data folder: these
// files are served to the page and written and deleted here, so a link could reach any file on the PC.
const folder = (): string => projectData('agent-pictures');
const asideFolder = (): string => path.join(folder(), 'deleted');
const unlinked = (d: string): boolean => noLinksBelow(dataPath(), d) && (!exists(d) || isPlainDir(d));
const writable = (d: string): string => {
  const linked = () => new Error('The agent pictures folder is a link; not writing there.');
  if (!unlinked(d)) throw linked();
  ensureDir(d);
  if (!unlinked(d)) throw linked();
  return d;
};
const dir = (): string => writable(folder());
const safeId = (id: string): string => {
  if (!id || /[\\/]/.test(id) || id === '.' || id === '..') throw new Error('No such agent.');
  return id;
};
const fileFor = (id: string, ext: Ext, d = folder()): string => path.join(d, `${safeId(id)}.${ext}`);
// a plain file (lstat: a link planted in its place is not followed)
const isPlainFile = (f: string): boolean => {
  try {
    return fs.lstatSync(f).isFile();
  } catch {
    return false;
  }
};

/** The agent's picture file, or null (none, it has gone, or it or its folder is a link). */
export function pictureFile(a: Pick<Agent, 'id' | 'picture'>): string | null {
  const p = a.picture;
  if (!p || !isExt(p.ext)) return null;
  const f = fileFor(a.id, p.ext);
  return unlinked(folder()) && isPlainFile(f) ? f : null;
}

// (a link in a file's place goes itself: rm doesn't follow it)
function removeFiles(id: string, d = folder()): void {
  if (!unlinked(d) || !exists(d)) return;
  for (const e of EXT) fs.rmSync(fileFor(id, e, d), { force: true });
}

/** Saves a picture (a data: URL of a PNG, JPG, WebP or GIF) as the agent's. Returns the agent. */
export function setPicture(id: string, name: unknown, dataUrl: unknown): Agent {
  const a = agents.get(id);
  if (!a) throw new Error('No such agent.');
  const raw = path
    .extname(String(name || ''))
    .slice(1)
    .toLowerCase();
  const ext = raw === 'jpeg' ? 'jpg' : raw;
  if (!isExt(ext)) throw new Error('Pick a picture: PNG, JPG, WebP or GIF.');
  const m = /^data:[^,]*;base64,([A-Za-z0-9+/=\s]+)$/i.exec(String(dataUrl || ''));
  if (!m) throw new Error("Couldn't read that file.");
  const buf = Buffer.from(m[1], 'base64');
  if (buf.length > PICTURE_MAX) throw new Error(`That picture is too big (${PICTURE_MAX / 1048576} MB at most).`);
  // the bytes have to be what the name says (an SVG could carry scripts)
  if (sniffImage(buf) !== ext) throw new Error(`That file isn't a real .${ext}.`);
  const d = dir();
  removeFiles(id, d);
  fs.writeFileSync(fileFor(id, ext, d), buf);
  log('agent', `New picture for ${a.name}`, { agentId: id });
  return agents.save({ ...a, picture: { ext, at: Date.now() } });
}

/** Back to the emoji. */
export function removePicture(id: string): Agent {
  const a = agents.get(id);
  if (!a) throw new Error('No such agent.');
  removeFiles(id);
  return agents.save({ ...a, picture: null });
}

/** A copy of an agent (duplicated, or copied with its team) gets its own copy of the picture. Returns the copy. */
export function copyPicture(from: Pick<Agent, 'id' | 'picture'>, to: Agent): Agent {
  const f = pictureFile(from);
  if (!f || !from.picture || !isExt(from.picture.ext)) return to;
  const d = dir();
  // (whatever was in its place goes first: copying onto a link would write where it points)
  removeFiles(to.id, d);
  fs.copyFileSync(f, fileFor(to.id, from.picture.ext, d));
  return agents.save({ ...to, picture: { ext: from.picture.ext, at: Date.now() } });
}

// A deleted agent's picture waits in deleted/, so it comes back if the agent is brought back from History.
// (Backups leave this folder out: they only take the pictures of agents that are there.)

/** A deleted agent's picture is set aside (any older one set aside for it goes). */
export function setAsidePicture(id: string): void {
  try {
    const d = dir();
    const aside = writable(asideFolder());
    for (const e of EXT) {
      const from = fileFor(id, e, d);
      const to = fileFor(id, e, aside);
      if (isPlainFile(from)) fs.renameSync(from, to);
      else fs.rmSync(to, { force: true });
    }
    removeFiles(id, d);
  } catch {
    /* nothing to set aside */
  }
}

/** The picture an agent brought back from History has: the one set aside when it was deleted, put back, or none.
 *  (Its type is the set-aside file's: the version brought back may be from before the picture last changed.) */
export function bringBackPicture(id: string): Agent['picture'] {
  try {
    const d = dir();
    const aside = asideFolder();
    const was = unlinked(aside) ? EXT.find((e) => isPlainFile(fileFor(id, e, aside))) : undefined;
    if (was) {
      removeFiles(id, d);
      fs.renameSync(fileFor(id, was, aside), fileFor(id, was, d));
    }
    const ext = EXT.find((e) => isPlainFile(fileFor(id, e, d)));
    return ext ? { ext, at: Date.now() } : null;
  } catch {
    return null;
  }
}
