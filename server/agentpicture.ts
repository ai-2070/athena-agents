// An agent's picture: a PNG, JPG, WebP or GIF shown instead of its emoji (which stays, for text and as the fallback).
// The file is in the project's agent-pictures folder, named after the agent; the agent only records its type and when.
import fs from 'node:fs';
import path from 'node:path';
import { agents, projectData, log } from './store.ts';
import { sniffImage } from './projects.ts';
import { ensureDir, exists } from './util.ts';
import type { Agent } from '../shared/types.ts';

// (a GIF isn't shrunk by the page first, so it gets more room than a team's picture)
export const PICTURE_MAX = 5 * 1024 * 1024;
const EXT = ['png', 'jpg', 'webp', 'gif'] as const;
type Ext = (typeof EXT)[number];
const isExt = (e: string): e is Ext => (EXT as readonly string[]).includes(e);

const dir = (): string => ensureDir(projectData('agent-pictures'));
const safeId = (id: string): string => {
  if (!id || /[\\/]/.test(id) || id === '.' || id === '..') throw new Error('No such agent.');
  return id;
};
const fileFor = (id: string, ext: Ext): string => path.join(dir(), `${safeId(id)}.${ext}`);

/** The agent's picture file, or null (none, or it has gone). */
export function pictureFile(a: Pick<Agent, 'id' | 'picture'>): string | null {
  const p = a.picture;
  if (!p || !isExt(p.ext)) return null;
  const f = fileFor(a.id, p.ext);
  return exists(f) ? f : null;
}

function removeFiles(id: string): void {
  for (const e of EXT) fs.rmSync(fileFor(id, e), { force: true });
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
  removeFiles(id);
  fs.writeFileSync(fileFor(id, ext), buf);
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
  fs.copyFileSync(f, fileFor(to.id, from.picture.ext));
  return agents.save({ ...to, picture: { ext: from.picture.ext, at: Date.now() } });
}

// A deleted agent's picture waits in deleted/, so it comes back if the agent is brought back from History.
// (Backups leave this folder out: they only take the pictures of agents that are there.)
const asideDir = (): string => ensureDir(path.join(dir(), 'deleted'));

/** A deleted agent's picture is set aside (any older one set aside for it goes). */
export function setAsidePicture(id: string): void {
  try {
    for (const e of EXT) {
      const from = fileFor(id, e);
      const to = path.join(asideDir(), `${safeId(id)}.${e}`);
      if (exists(from)) fs.renameSync(from, to);
      else fs.rmSync(to, { force: true });
    }
  } catch {
    /* nothing to set aside */
  }
}

/** The picture an agent brought back from History has: the one set aside when it was deleted, put back, or none. */
export function bringBackPicture(id: string, was: Agent['picture']): Agent['picture'] {
  if (!was || !isExt(was.ext)) return null;
  try {
    const aside = path.join(asideDir(), `${safeId(id)}.${was.ext}`);
    if (exists(aside)) {
      removeFiles(id);
      fs.renameSync(aside, fileFor(id, was.ext));
    }
    return exists(fileFor(id, was.ext)) ? { ext: was.ext, at: Date.now() } : null;
  } catch {
    return null;
  }
}
