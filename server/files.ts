// Files the dashboard may show in the browser (previews in chats), reveal in Explorer / Finder and
// (in the desktop app) open with their default program:
// only inside the project's folders, never anywhere else on the disk.
import fs from 'node:fs';
import path from 'node:path';
import { dataPath, insideRoots, openWithShell, revealInShell, runnable } from './util.ts';
import { agents, getSettings, projectData } from './store.ts';
import { ensureBrain } from './projects.ts';
import { comfyOutputDirs } from './programs.ts';
import type { FileInfo, FileKind } from '../shared/types.ts';

export type { FileInfo, FileKind } from '../shared/types.ts';

/** The folders files may be shown from: the project's Brain folder, its knowledge, outputs, ComfyUI
 *  outputs, the agents' own workspace folders and the folders allowed in Settings. */
export function viewRoots(): string[] {
  const workspaces = agents
    .list()
    .map((a) => a.workspace)
    .filter((w): w is string => !!w && path.isAbsolute(w));
  return [
    ensureBrain(),
    projectData('knowledge'),
    projectData('tool-images'),
    dataPath('outputs'),
    ...comfyOutputDirs(),
    ...workspaces,
    ...(getSettings().allowedFolders || []),
  ];
}

/** The real path of p when it is inside one of the folders above (links followed), else null. */
export const viewable = (p: unknown, roots = viewRoots()): string | null =>
  typeof p === 'string' && p.trim() && path.isAbsolute(p.trim()) ? insideRoots(path.resolve(p.trim()), roots) : null;

const IMAGE = /\.(png|jpe?g|webp|gif)$/i;
const VIDEO = /\.(mp4|webm|m4v|mov)$/i;
const AUDIO = /\.(mp3|wav|ogg|oga|m4a)$/i;
// 3D models the page can show (.blend and the like stay plain files)
const MODEL = /\.(glb|gltf|obj|stl|ply|fbx)$/i;

export const kindOf = (p: string, isDir = false): FileKind =>
  isDir
    ? 'folder'
    : IMAGE.test(p)
      ? 'image'
      : VIDEO.test(p)
        ? 'video'
        : AUDIO.test(p)
          ? 'audio'
          : MODEL.test(p)
            ? 'model'
            : 'file';

/** Looks up the paths a chat mentions (up to 50 at a time). */
export function fileInfo(paths: unknown): FileInfo[] {
  const list = (Array.isArray(paths) ? paths : []).filter((p): p is string => typeof p === 'string').slice(0, 50);
  const roots = viewRoots();
  return list.map((raw): FileInfo => {
    const real = viewable(raw, roots);
    if (!real) return { path: raw, ok: false };
    try {
      const st = fs.statSync(real);
      return {
        path: raw,
        ok: true,
        kind: kindOf(real, st.isDirectory()),
        name: path.basename(real),
        size: st.isDirectory() ? 0 : st.size,
        modified: st.mtimeMs,
      };
    } catch {
      return { path: raw, ok: false };
    }
  });
}

/** Shows the file selected in Explorer / Finder. Throws (status 403/404) for paths outside the folders. */
export function reveal(p: unknown): void {
  const real = viewable(p);
  if (!real) throw Object.assign(new Error('That file is outside the dashboard folders.'), { status: 403 });
  if (!fs.existsSync(real)) throw Object.assign(new Error('That file is no longer there.'), { status: 404 });
  revealInShell(real);
}

/** Opens a web link in the default browser: the desktop app's page asks, as its window doesn't open links in the
 *  browser itself. Only there (a browser opens its own links), and only http and https: never a file or another
 *  scheme that could run something. */
export function openLink(url: unknown): void {
  if (!process.env.DASH_DESKTOP)
    throw Object.assign(new Error('Links open from here only in the desktop app.'), { status: 404 });
  const text = String(url ?? '');
  let parsed: URL | null = null;
  try {
    parsed = new URL(text);
  } catch {
    /* not a link */
  }
  if (!parsed || !/^https?:$/.test(parsed.protocol) || text.length > 4096 || /[\s]/.test(text))
    throw Object.assign(new Error('Only web links (http or https) open from here.'), { status: 400 });
  openWithShell(parsed.href);
}

/** Opens the file with its default program (a folder in Explorer / Finder). Programs and scripts are
 *  never started this way: agents write files here, and opening one must not run it. */
export function open(p: unknown): void {
  const real = viewable(p);
  if (!real) throw Object.assign(new Error('That file is outside the dashboard folders.'), { status: 403 });
  if (!fs.existsSync(real)) throw Object.assign(new Error('That file is no longer there.'), { status: 404 });
  if (runnable(p) || runnable(real))
    throw Object.assign(new Error(`${path.basename(real)} is a program or script, so it isn't opened from here.`), {
      status: 403,
    });
  openWithShell(real);
}
