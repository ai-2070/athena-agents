// Small shared helpers: paths, ids, JSON files, process helpers.
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { pipeline } from 'node:stream';
import type { Writable } from 'node:stream';
import os from 'node:os';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import type { ChildProcess, SpawnOptions } from 'node:child_process';
import { fileURLToPath } from 'node:url';

/** Whether this import.meta.url is inside a compiled program. On Windows Bun 1.5 writes its B:/~BUN as B:/%7EBUN. */
export const isCompiled = (url: string): boolean => /^file:\/\/\/(\$bunfs|[A-Z]:\/(~|%7E)BUN)\//i.test(url);
/** The server compiled ahead of time, as the desktop app runs it where it can (scripts/compile-server.ts). Its own code
 *  has no folder on disk then (import.meta.url names one inside the program), so `--app` says where the app's is. */
export const COMPILED = isCompiled(import.meta.url);
const appArg = COMPILED ? process.argv[process.argv.indexOf('--app') + 1] : '';
export const ROOT = COMPILED ? path.resolve(appArg) : path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
// tests point this at a throwaway folder
export const DATA = process.env.DASH_DATA ? path.resolve(process.env.DASH_DATA) : path.join(ROOT, 'data');
// What agents' CLIs start themselves: the MCP bridge, and the starter of an MCP server with keys Codex mustn't have.
// The desktop app ships the server bundled, as .js.
const ownScript = (name: string): string => {
  const js = path.join(ROOT, 'server', `${name}.js`);
  return fs.existsSync(js) ? js : path.join(ROOT, 'server', `${name}.ts`);
};
export const BRIDGE_SCRIPT = ownScript('mcp-bridge');
export const START_SCRIPT = ownScript('mcp-start');
export const HOME = os.homedir();
export const IS_WIN = process.platform === 'win32';
export let PORT = Number(process.env.DASH_PORT || 4800);
export function setPort(p: number | string | undefined | null) {
  PORT = Number(p) || PORT;
}

export const dataPath = (...p: string[]): string => path.join(DATA, ...p);

export function uid(prefix = ''): string {
  return prefix + Date.now().toString(36) + crypto.randomBytes(4).toString('hex');
}

/** A name as a short id for folders and links: a-z, 0-9 and - only. A name with none of those (Japanese, Arabic…) gives
 *  an id of its own, always the same one: "item" for all of them made every such name one and the same. */
export function slugify(s: unknown): string {
  const name = String(s || '').toLowerCase();
  const slug = name
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);
  if (slug) return slug;
  const key = name.normalize('NFC').trim();
  return key ? `item-${crypto.createHash('sha256').update(key).digest('hex').slice(0, 8)}` : 'item';
}

// Windows can't have these as file names
const RESERVED = /^(con|prn|aux|nul|com\d|lpt\d)(\..*)?$/i;
const NAME_MAX = 150;
/** Most systems allow 255 bytes in a name: room is left for what a copy adds (" (2)", ".part"). */
const NAME_MAX_BYTES = 220;

/** One part of a path, made safe for every OS: no separators, control or reserved characters, no "..". A name that is
 *  too long is shortened before its ending, which says what kind of file it is. */
export function cleanName(s: unknown): string {
  let n = String(s || '')
    .normalize('NFC')
    .replace(/[\u0000-\u001f<>:"|?*\\/]/g, '_')
    .trim()
    .replace(/[. ]+$/, '');
  if (!n) return '';
  if (RESERVED.test(n)) n = `_${n}`;
  const fits = (x: string) => x.length <= NAME_MAX && Buffer.byteLength(x) <= NAME_MAX_BYTES;
  if (fits(n)) return n;
  const ext = path.extname(n).length <= 20 ? path.extname(n) : '';
  const stem = [...n.slice(0, n.length - ext.length)].slice(0, NAME_MAX);
  while (!fits(stem.join('') + ext)) stem.pop();
  return stem.join('').replace(/[. ]+$/, '') + ext;
}

/** Whether cleanName made another name of it than the one it was given: two different ones can come out the same. */
export const nameChanged = (given: string, clean: string): boolean => given.normalize('NFC').trim() !== clean;

/** The file to save text as `name` in dir: that one when it is free or holds what may be replaced (mine), else
 *  "name (2).md", "name (3).md"… so nothing already there is lost. */
export function freeTextFile(dir: string, name: string, mine: (text: string) => boolean): string {
  const ext = path.extname(name);
  for (let i = 1; ; i++) {
    const file = path.join(dir, i === 1 ? name : `${name.slice(0, name.length - ext.length)} (${i})${ext}`);
    try {
      if (mine(fs.readFileSync(file, 'utf8'))) return file;
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'ENOENT') return file;
      // (a folder of that name, or a file that can't be read now: the next name)
      if (i > 1000) throw e;
    }
  }
}

export function ensureDir(dir: string): string {
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

// A UTF-8 file some editors on Windows save starts with a mark (BOM) that JSON doesn't allow.
export const stripBom = (text: string): string => (text.charCodeAt(0) === 0xfeff ? text.slice(1) : text);

/** A saved file that is there but can't be read (damaged, or held open by another program). Nothing is written over it. */
export class UnreadableFile extends Error {
  readonly status = 503;
  /** For telling about it before anything was saved: what is in it is missing meanwhile. */
  readonly notice: string;
  constructor(file: string) {
    const why = 'It may be damaged, or open in another program.';
    super(
      `${path.basename(file)} can't be read, so nothing was changed. ${why} Fix it or put a good copy in its place, then try again. It is here: ${file}`,
    );
    this.name = 'UnreadableFile';
    this.notice = `${path.basename(file)} can't be read, so what is in it is missing for now. ${why} It is left as it is: fix it or put a good copy in its place. It is here: ${file}`;
  }
}

// Another program (antivirus, an editor, a sync tool) can hold a file for a moment: these are tried again.
const LOCKED = new Set(['EPERM', 'EBUSY', 'EACCES', 'EMFILE', 'ENFILE']);
const isLocked = (e: unknown): boolean => LOCKED.has((e as NodeJS.ErrnoException).code ?? '');
const pause = (ms: number) => void Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

// The files whose last read failed. What a caller then has is a fallback, so it isn't saved over them (writeJSON).
const unread = new Set<string>();
// The files known to hold good JSON, as they were then (size and time): written here, or checked before a write.
const good = new Map<string, string>();
let onUnreadable: ((error: UnreadableFile) => void) | null = null;
/** Told once each time a saved file turns out unreadable (store.ts logs it, so you see why something is missing). */
export function whenUnreadable(fn: (error: UnreadableFile) => void): void {
  onUnreadable = fn;
}
/** The data folder's files that can't be read now (looked at again: one may be fixed or gone since). */
export const unreadableFiles = (): UnreadableFile[] =>
  [...unread].filter((f) => isInside(DATA, f) && loadJSON(f).state === 'unreadable').map((f) => new UnreadableFile(f));

/** A JSON file's value; missing when there is none (or it is blank, as a power cut can leave it: nothing in it to lose). */
type Loaded = { state: 'ok'; value: unknown } | { state: 'missing' } | { state: 'unreadable' };
function loadJSON(file: string): Loaded {
  const key = path.resolve(file);
  const found = ((): Loaded => {
    for (let i = 1; ; i++) {
      let text: string;
      try {
        text = fs.readFileSync(file, 'utf8');
      } catch (e) {
        const code = (e as NodeJS.ErrnoException).code;
        if (code === 'ENOENT' || code === 'ENOTDIR') return { state: 'missing' };
        // (one already known to be unreadable isn't waited for again)
        if (!isLocked(e) || i > 5 || unread.has(key)) return { state: 'unreadable' };
        pause(15 * i);
        continue;
      }
      try {
        return { state: 'ok', value: JSON.parse(stripBom(text)) };
      } catch {
        if (!/^[\s\0]*$/.test(stripBom(text))) return { state: 'unreadable' };
        // (empty: it may be being written right now)
        if (i > 2) return { state: 'missing' };
        pause(15);
      }
    }
  })();
  if (found.state !== 'unreadable') unread.delete(key);
  else if (!unread.has(key)) {
    unread.add(key);
    if (isInside(DATA, key)) onUnreadable?.(new UnreadableFile(key));
  }
  return found;
}

// Without a fallback a missing or broken file gives null. (Saving what was made from that is refused: see writeJSON.)
export function readJSON<T = unknown>(file: string, fallback: T): T;
export function readJSON<T = unknown>(file: string, fallback?: null): T | null;
export function readJSON<T>(file: string, fallback: T | null = null): T | null {
  const found = loadJSON(file);
  return found.state === 'ok' ? (found.value as T) : fallback;
}

/** As readJSON, but a file that is there and can't be read throws (UnreadableFile) instead of giving the fallback. */
export function readJSONStrict<T = unknown>(file: string, fallback: T): T {
  const found = loadJSON(file);
  if (found.state === 'unreadable') throw new UnreadableFile(path.resolve(file));
  return found.state === 'ok' ? (found.value as T) : fallback;
}

/** A file as the answer to a request. It is closed however that ends: a player drops a video's download at each jump. */
export function streamFile(res: Writable, file: string, part: { start?: number; end?: number } = {}): void {
  pipeline(fs.createReadStream(file, part), res, () => {});
}

const stampOf = (file: string): string | null => {
  try {
    // (a link isn't followed: the rename below takes its place and leaves what it points at alone)
    const st = fs.lstatSync(file);
    return st.isFile() ? `${st.size}:${st.mtimeMs}:${st.ino}` : null;
  } catch {
    return null;
  }
};

export interface WriteOptions {
  /** The value doesn't come from an earlier read of the file (a whole item its writer has in memory), so only what is
   *  on disk now counts. */
  whole?: boolean;
  /** An unreadable file here is no loss: 'replace' writes over it (a cache), 'aside' keeps it beside as
   *  <name>.damaged-<time> first (a record of work the app keeps for itself, which mustn't stop it). */
  damaged?: 'replace' | 'aside';
}

// Before a file is written over: it can be read, or there is nothing there. Else what is in it would be lost.
function checkReplaceable(file: string, { whole, damaged }: WriteOptions): void {
  const key = path.resolve(file);
  const failed = unread.has(key);
  const stamp = stampOf(file);
  if (stamp === null) return void unread.delete(key);
  if (!failed && good.get(key) === stamp) return;
  if (loadJSON(file).state !== 'unreadable') {
    good.set(key, stamp);
    // readable again, but this value was made without what is in it: the next try has that
    if (failed && !whole) throw new UnreadableFile(key);
    return;
  }
  if (damaged !== 'aside') throw new UnreadableFile(key);
  fs.renameSync(file, `${file}.damaged-${Date.now()}`);
  unread.delete(key);
}

// Write to a temp file first, then rename, so a crash never leaves half a file. A file that is there but can't be read
// is never written over (UnreadableFile), unless damaged says so.
export function writeJSON<T>(file: string, value: T, options: WriteOptions = {}): T {
  if (options.damaged !== 'replace') checkReplaceable(file, options);
  ensureDir(path.dirname(file));
  const tmp = `${file}.${process.pid}.${crypto.randomBytes(3).toString('hex')}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(value, null, 2));
  // Antivirus or an editor can hold the file for a moment on Windows: retry briefly.
  for (let i = 0; ; i++) {
    try {
      fs.renameSync(tmp, file);
      break;
    } catch (e) {
      if (i >= 8 || !['EPERM', 'EBUSY', 'EACCES'].includes((e as NodeJS.ErrnoException).code ?? '')) {
        try {
          fs.unlinkSync(tmp);
        } catch {
          /* ignore */
        }
        throw e;
      }
      pause(25 * (i + 1));
    }
  }
  const key = path.resolve(file);
  unread.delete(key);
  const stamp = stampOf(file);
  if (stamp) good.set(key, stamp);
  return value;
}

// Is p inside the folder root (or root itself, with orEqual)? Windows paths ignore case; other systems' don't,
// so lowercasing there would let /Brain/Uploads pass for /Brain/uploads.
export function isInside(root: string, p: string, { orEqual = false }: { orEqual?: boolean } = {}): boolean {
  const norm = (x: string) => (IS_WIN ? path.resolve(x).toLowerCase() : path.resolve(x));
  const r = norm(root);
  const q = norm(p);
  return (orEqual && q === r) || q.startsWith(r.endsWith(path.sep) ? r : r + path.sep);
}

/** A JSON file, only when it is a plain file: a link could point at data/secrets.json or anywhere else. */
export function readPlain<T>(file: string, fallback: T): T {
  try {
    if (!fs.lstatSync(file).isFile()) return fallback;
  } catch {
    return fallback;
  }
  return readJSON<T>(file, fallback);
}

/** A folder that is really there, not a link to one (lstat: the link itself is not followed). */
export function isPlainDir(p: string): boolean {
  try {
    return fs.lstatSync(p).isDirectory();
  } catch {
    return false;
  }
}

/** A plain file (lstat: a link in its place is not followed). */
export function isPlainFile(p: string): boolean {
  try {
    return fs.lstatSync(p).isFile();
  } catch {
    return false;
  }
}

export function exists(p: string): boolean {
  try {
    fs.accessSync(p);
    return true;
  } catch {
    return false;
  }
}

// Where a path really is on disk, with every link followed. A path that doesn't exist yet (a new file)
// is placed under the real location of its nearest existing folder. Returns null when that can't be
// worked out safely: a link that points nowhere, a link loop, or a folder that can't be read.
export function realTarget(p: string): string | null {
  const abs = path.resolve(p);
  const rest: string[] = [];
  let head = abs;
  for (;;) {
    try {
      return path.join(fs.realpathSync.native(head), ...rest);
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'ENOENT') return null;
      // ENOENT also comes from a link whose target is missing: writing through it would land outside
      try {
        fs.lstatSync(head);
        return null;
      } catch {
        /* really not there: try the folder above */
      }
      const parent = path.dirname(head);
      if (parent === head) return abs;
      rest.unshift(path.basename(head));
      head = parent;
    }
  }
}

/** Whether p is really where it says under root: no link on the way from root to it (root itself may be one). */
export function noLinksBelow(root: string, p: string): boolean {
  const r = realTarget(root);
  const q = realTarget(p);
  if (!r || !q) return false;
  const fold = (x: string) => (IS_WIN ? x.toLowerCase() : x);
  return fold(q) === fold(path.join(r, path.relative(path.resolve(root), path.resolve(p))));
}

/** Two paths are the same folder: links followed, and case ignored only on Windows. A folder that isn't there is no
 *  other folder. */
export function sameFolder(a: string, b: string): boolean {
  const ra = realTarget(a);
  const rb = realTarget(b);
  const fold = (x: string) => (IS_WIN ? x.toLowerCase() : x);
  return !!ra && !!rb && fold(ra) === fold(rb);
}

// The real location of p when it lies inside one of roots (links followed on both sides), else null.
// Case is ignored only on Windows. Elsewhere a folder may have a sibling that differs only in case
// (Linux), and real paths already come back in the folder's own case where the disk ignores it (macOS).
export function insideRoots(p: string, roots: string[]): string | null {
  const real = realTarget(p);
  if (!real) return null;
  const fold = (s: string) => (IS_WIN ? s.toLowerCase() : s);
  const target = fold(real);
  for (const root of roots) {
    const r = fold(realTarget(root) || path.resolve(root));
    if (target === r || target.startsWith(r.endsWith(path.sep) ? r : r + path.sep)) return real;
  }
  return null;
}

export function listDirs(dir: string): string[] {
  try {
    return fs
      .readdirSync(dir, { withFileTypes: true })
      .filter((d) => d.isDirectory())
      .map((d) => d.name);
  } catch {
    return [];
  }
}

export function listFiles(dir: string, filter: (name: string) => boolean = () => true): string[] {
  try {
    return fs
      .readdirSync(dir, { withFileTypes: true })
      .filter((d) => d.isFile() && filter(d.name))
      .map((d) => d.name);
  } catch {
    return [];
  }
}

export interface WalkOptions {
  maxDepth?: number;
  /** Gets the full path of each file. */
  filter?: (file: string) => boolean;
  limit?: number;
}

export function walk(dir: string, { maxDepth = 6, filter = () => true, limit = 5000 }: WalkOptions = {}): string[] {
  const out: string[] = [];
  const visit = (d: string, depth: number) => {
    if (depth > maxDepth || out.length >= limit) return;
    let entries: fs.Dirent[] = [];
    try {
      entries = fs.readdirSync(d, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) {
        if (e.name === 'node_modules' || e.name.startsWith('.git')) continue;
        visit(p, depth + 1);
      } else if (filter(p)) out.push(p);
      if (out.length >= limit) return;
    }
  };
  visit(dir, 0);
  return out;
}

// Find an executable on PATH (respects PATHEXT on Windows).
const whichCache = new Map<string, string | null>();
export function which(cmd: string): string | null {
  if (whichCache.has(cmd)) return whichCache.get(cmd) ?? null;
  let found: string | null = null;
  if (path.isAbsolute(cmd)) found = exists(cmd) ? cmd : null;
  else {
    const exts = IS_WIN ? (process.env.PATHEXT || '.EXE;.CMD;.BAT;.COM').split(';').map((e) => e.toLowerCase()) : [''];
    const dirs = (process.env.PATH || '').split(path.delimiter).filter(Boolean);
    // Common user-level install spots that are not always on PATH.
    dirs.push(
      path.join(HOME, '.local', 'bin'),
      path.join(HOME, 'AppData', 'Local', 'hermes', 'bin'),
      path.join(HOME, '.bun', 'bin'),
    );
    outer: for (const d of dirs) {
      // (a name that already ends in one, like notepad.exe, is looked for as it is first)
      const suffixed = IS_WIN && /\.(exe|cmd|bat|com)$/i.test(cmd);
      for (const ext of IS_WIN ? [...(suffixed ? [''] : []), '.exe', '.cmd', '.bat', ...exts] : ['']) {
        const p = path.join(d, cmd + ext);
        if (exists(p)) {
          found = p;
          break outer;
        }
      }
    }
  }
  whichCache.set(cmd, found);
  return found;
}
export function clearWhichCache() {
  whichCache.clear();
}

/** A shell that runs one command and exits: its program, its name for people, and its arguments. */
export interface CommandShell {
  exe: string;
  name: string;
  args: (command: string) => string[];
}

/** PowerShell 7 (pwsh) when it's installed. Otherwise Windows PowerShell on Windows, and bash (else sh)
 *  on macOS and Linux, where `powershell` usually doesn't exist. No profiles or prompts in any of them. */
export function pickShell(win: boolean, find: (cmd: string) => string | null): CommandShell {
  const pwsh = find('pwsh');
  const ps = (exe: string, name: string): CommandShell => ({
    exe,
    name,
    args: (c) => ['-NoProfile', '-NonInteractive', '-Command', c],
  });
  if (pwsh) return ps(pwsh, 'PowerShell 7');
  if (win) return ps(find('powershell') || 'powershell', 'Windows PowerShell');
  const bash = find('bash');
  if (bash) return { exe: bash, name: 'bash', args: (c) => ['--noprofile', '--norc', '-c', c] };
  return { exe: find('sh') || '/bin/sh', name: 'sh', args: (c) => ['-c', c] };
}

let shellCache: CommandShell | null = null;
/** The shell run_command uses on this PC, picked once. */
export function commandShell(): CommandShell {
  return (shellCache ??= pickShell(IS_WIN, which));
}

/** What an npm (or pnpm) .cmd shim runs: node and the package's script, read from the shim. Null for
 *  any other .cmd, or when the script or node isn't there. */
export function shimTarget(shim: string): { command: string; args: string[] } | null {
  let text = '';
  try {
    if (fs.statSync(shim).size > 20_000) return null;
    text = fs.readFileSync(shim, 'utf8');
  } catch {
    return null;
  }
  // "%dp0%\node_modules\@openai\codex\bin\codex.js" (npm) or "%~dp0\..\codex\bin\codex.js" (pnpm)
  // or "NPX_CLI_JS=%~dp0\node_modules\npm\bin\npx-cli.js" (the npx and npm that come with Node)
  const m = /"%~?dp0%?\\?([^"%]+?\.[cm]?js)"/i.exec(text) || /"NP[MX]_CLI_JS=%~dp0\\?([^"%]+?\.js)"/i.exec(text);
  if (!m) return null;
  // (one that starts something other than node, or node with options of its own, is not just its script)
  const prog = /"_prog=(?!%)([^"]+)"/i.exec(text)?.[1]?.trim();
  if (prog && !/^node(\.exe)?$/i.test(prog)) return null;
  const before = text.slice(text.lastIndexOf('\n', m.index) + 1, m.index);
  if (/("%_prog%"|node\.exe"|\bnode)\s+\S.*$/i.test(before)) return null;
  const dir = path.dirname(shim);
  const script = path.resolve(dir, m[1].replace(/\\/g, '/'));
  if (!exists(script)) return null;
  const local = path.join(dir, 'node.exe');
  const node = exists(local) ? local : which('node');
  return node && /\.exe$/i.test(node) ? { command: node, args: [script] } : null;
}

// Build a spawn() call that works for .cmd/.bat shims on Windows too.
export function spawnCommand(cmd: string, args: string[] = [], opts: SpawnOptions = {}): ChildProcess {
  const exe = which(cmd) || cmd;
  if (IS_WIN && /\.(cmd|bat)$/i.test(exe)) {
    // These go through cmd.exe, which would interpret these characters: refuse rather than risk injection.
    const bad = args.find((a) => /["%!^&|<>\r\n]/.test(String(a)));
    // An npm-installed CLI (codex.cmd) only starts node with its script: start that directly instead, no
    // cmd.exe in between, so its arguments (Codex's quoted settings) go through as they are.
    const direct = bad !== undefined ? shimTarget(exe) : null;
    if (direct) return spawn(direct.command, [...direct.args, ...args], { windowsHide: true, ...opts });
    if (bad !== undefined)
      throw new Error(
        `This argument has characters that can't be passed safely to ${path.basename(exe)}: ${String(bad).slice(0, 80)}`,
      );
    const quoted = [exe, ...args].map(winQuote).join(' ');
    return spawn(process.env.ComSpec || 'cmd.exe', ['/d', '/s', '/c', `"${quoted}"`], {
      ...opts,
      windowsVerbatimArguments: true,
      windowsHide: true,
    });
  }
  return spawn(exe, args, { windowsHide: true, ...opts });
}

export function winQuote(a: string): string {
  a = String(a);
  if (a && !/[\s"&|<>^%()]/.test(a)) return a;
  return `"${a.replace(/(\\*)"/g, '$1$1\\"').replace(/(\\+)$/, '$1$1')}"`;
}

export interface RunOptions {
  timeout?: number;
  input?: string | Buffer;
  cwd?: string;
  /** Added on top of this process's environment. */
  env?: Record<string, string | undefined>;
  maxBytes?: number;
  signal?: AbortSignal;
  /** Each line of its output as it comes (for programs that stream, e.g. JSON lines). */
  onLine?: (line: string) => void;
}

/** code is null when the process was killed by a signal, -1 when it couldn't start. */
export interface RunResult {
  code: number | null;
  stdout: string;
  stderr: string;
}

/** Text collected up to max characters: past that, its first and last halves, saying how much was left out. */
function kept(max: number): { add: (d: string) => void; text: () => string } {
  const half = Math.max(1, Math.floor(max / 2));
  let head = '';
  let tail = '';
  let dropped = 0;
  return {
    add(d: string) {
      if (head.length < half) {
        const take = d.slice(0, half - head.length);
        head += take;
        d = d.slice(take.length);
      }
      if (!d) return;
      tail += d;
      if (tail.length > half) {
        dropped += tail.length - half;
        tail = tail.slice(-half);
      }
    },
    text: () => (dropped ? `${head}\n[… ${dropped} characters left out …]\n${tail}` : head + tail),
  };
}

// Run a command and collect its output.
export function run(
  cmd: string,
  args: string[] = [],
  { timeout = 60000, input, cwd, env, maxBytes = 2_000_000, signal, onLine }: RunOptions = {},
): Promise<RunResult> {
  return new Promise<RunResult>((resolve) => {
    // (over maxBytes, the start and the end are kept: the end is where a build's errors and a summary are)
    const out = kept(maxBytes);
    let partial = '';
    // a line longer than maxBytes is dropped (up to its end), so the buffer never grows past it
    let skipping = false;
    const lines = (d: string, end = false) => {
      if (!onLine) return;
      partial += d;
      let nl;
      while ((nl = partial.indexOf('\n')) !== -1) {
        const line = partial.slice(0, nl);
        partial = partial.slice(nl + 1);
        // (the end of one that grew too long, or a whole one that came too long at once)
        if (skipping || line.length > maxBytes) {
          skipping = false;
          continue;
        }
        try {
          onLine(line);
        } catch {
          /* a listener's problem is not the program's */
        }
      }
      if (partial.length > maxBytes) {
        partial = '';
        skipping = true;
      }
      if (skipping && end) partial = '';
      if (end && partial) {
        const last = partial;
        partial = '';
        try {
          onLine(last);
        } catch {
          /* as above */
        }
      }
    };
    const err = kept(maxBytes);
    let done = false;
    let child: ChildProcess;
    try {
      // (its own process group off Windows, so Stop and the time limit reach what it starts too: see killTree)
      child = spawnCommand(cmd, args, {
        cwd,
        env: env ? { ...process.env, ...env } : process.env,
        ...(IS_WIN ? {} : { detached: true }),
      });
      if (!IS_WIN) groups.add(child);
    } catch (e) {
      resolve({ code: -1, stdout: '', stderr: String((e as Error).message || e) });
      return;
    }
    let giveUp: ReturnType<typeof setTimeout> | undefined;
    const finish = (code: number | null) => {
      if (done) return;
      lines('', true);
      done = true;
      clearTimeout(timer);
      clearTimeout(giveUp);
      signal?.removeEventListener('abort', onAbort);
      resolve({ code, stdout: out.text(), stderr: err.text() });
    };
    // Something it started that got away (into a group of its own) can keep the output open: don't wait for ever.
    const end = () => {
      killTree(child);
      giveUp ??= setTimeout(() => {
        child.stdout?.destroy();
        child.stderr?.destroy();
        finish(child.exitCode);
      }, SETTLE_MS);
    };
    const timer = setTimeout(() => {
      if (!done) {
        err.add(`\n[timed out after ${Math.round(timeout / 1000)}s]`);
        end();
      }
    }, timeout);
    const onAbort = () => {
      err.add('\n[stopped]');
      end();
    };
    if (signal?.aborted) onAbort();
    signal?.addEventListener('abort', onAbort);
    child.stdout?.setEncoding('utf8');
    child.stderr?.setEncoding('utf8');
    child.stdout?.on('data', (d: string) => {
      out.add(d);
      lines(d);
    });
    child.stderr?.on('data', (d: string) => {
      err.add(d);
    });
    child.stdin?.on('error', () => {});
    child.on('error', (e) => {
      err.add(String(e.message || e));
    });
    child.on('close', (code: number | null) => finish(code));
    if (input != null) child.stdin?.end(input);
    else child.stdin?.end();
  });
}

/** How long a stopped command gets to end before it is killed outright, and before run() stops waiting on it. */
const KILL_GRACE_MS = 3000;
const SETTLE_MS = 5000;
// Processes started as their own group (run() off Windows): killTree ends the whole group, not just the first.
const groups = new WeakSet<ChildProcess>();

/** How a process tree is ended on Windows: taskkill's exit code (null: it couldn't start), and how long to wait before
 *  each further try. (Tests put their own here.) */
export const TREE_KILL = {
  run: (pid: number) =>
    new Promise<number | null>((resolve) => {
      try {
        spawn('taskkill', ['/pid', String(pid), '/t', '/f'], { windowsHide: true, stdio: 'ignore' })
          .on('error', () => resolve(null))
          .on('exit', resolve);
      } catch {
        resolve(null);
      }
    }),
  waits: [200, 500, 1000],
};
// taskkill's "there is no such process"
const NOT_THERE = 128;

/** Windows: ends a process and everything it started. To find what it started, taskkill asks a service of Windows (WMI)
 *  that now and then refuses for a moment, and then it ends nothing: it is tried again, and at last the process itself
 *  is ended, so Stop never leaves it going. ended: known to have ended by now (its id may be another's since). */
export async function killTreeOf(pid: number, ended: () => boolean = () => false): Promise<void> {
  for (const wait of [0, ...TREE_KILL.waits]) {
    if (wait) await new Promise((r) => setTimeout(r, wait));
    if (ended()) return;
    try {
      process.kill(pid, 0);
    } catch {
      return; // gone
    }
    const code = await TREE_KILL.run(pid);
    if (code === 0 || code === NOT_THERE) return;
  }
  try {
    if (!ended()) process.kill(pid, 'SIGKILL');
  } catch {
    /* gone meanwhile */
  }
}

export function killTree(child: ChildProcess | null | undefined) {
  if (!child) return;
  const group = groups.has(child) && child.pid ? child.pid : 0;
  // (the first process may have ended while what it started goes on)
  if (child.exitCode != null && !group) return;
  if (IS_WIN && child.pid)
    return void killTreeOf(child.pid, () => child.exitCode !== null || child.signalCode !== null);
  const send = (sig: NodeJS.Signals) => {
    try {
      if (group) process.kill(-group, sig);
      else child.kill(sig);
    } catch {
      /* already gone */
    }
  };
  send('SIGTERM');
  // one that ignores SIGTERM is killed outright
  setTimeout(() => {
    if (group || child.exitCode == null) send('SIGKILL');
  }, KILL_GRACE_MS).unref();
}

// Start a GUI program and forget about it.
export function launchDetached(exe: string, args: string[] = [], opts: SpawnOptions = {}): number | undefined {
  const child = spawn(exe, args, { detached: true, stdio: 'ignore', windowsHide: false, ...opts });
  child.on('error', () => {});
  child.unref();
  return child.pid;
}

// Open a file, folder, URL or .lnk with its default handler.
// No cmd.exe here: URLs go to the URL handler, files and folders to Explorer.
// Files that run code when opened (Adobe apps run the .jsx / .jsxbin scripts they are handed;
// a macOS .app folder or a Linux .desktop file starts a program).
const RUNNABLE =
  /\.(exe|com|bat|cmd|ps1|psm1|vbs|vbe|js|jse|jsx|jsxbin|wsf|wsh|hta|msi|msp|scr|cpl|lnk|url|reg|jar|py|pyw|pyz|pyzw|msc|chm|jnlp|sh|command|terminal|tool|workflow|scpt|applescript|appref-ms|application|gadget|inf|pif|scf|app|pkg|appimage|desktop)$/i;
// A name as Windows opens it: trailing spaces and dots don't count ("x.py. " opens x.py), nor a ::$DATA stream.
export const asOpened = (p: unknown): string =>
  String(p ?? '')
    .trim()
    .replace(/::\$data$/i, '')
    .replace(/[\s.]+$/, '');
/** Whether opening this file with its default program would run code. */
export const runnable = (p: unknown): boolean => RUNNABLE.test(asOpened(p));

export function openWithShell(target: string) {
  target = String(target);
  if (/[\r\n]/.test(target)) throw new Error('Invalid path or link.');
  if (IS_WIN) {
    const isUrl = /^https?:\/\//i.test(target);
    const [exe, args]: [string, string[]] = isUrl
      ? ['rundll32.exe', ['url.dll,FileProtocolHandler', target]]
      : ['explorer.exe', [path.resolve(target)]];
    const child = spawn(exe, args, { detached: true, stdio: 'ignore', windowsHide: false });
    child.on('error', () => {});
    child.unref();
  } else {
    const child = spawn(process.platform === 'darwin' ? 'open' : 'xdg-open', [target], {
      detached: true,
      stdio: 'ignore',
    });
    child.on('error', () => {});
    child.unref();
  }
}

// Show a file or folder selected in Explorer / Finder (Linux: open the folder it is in).
export function revealInShell(target: string) {
  target = path.resolve(String(target));
  if (/[\r\n]/.test(target)) throw new Error('Invalid path.');
  let isDir = false;
  try {
    isDir = fs.statSync(target).isDirectory();
  } catch {
    /* gone: open what is left */
  }
  const [exe, args]: [string, string[]] = IS_WIN
    ? // "/select," then the path as its own argument: Explorer opens the folder with it selected
      ['explorer.exe', ['/select,', target]]
    : process.platform === 'darwin'
      ? ['open', ['-R', target]]
      : ['xdg-open', [isDir ? target : path.dirname(target)]];
  const child = spawn(exe, args, { detached: true, stdio: 'ignore', windowsHide: false });
  child.on('error', () => {});
  child.unref();
}

export interface FetchJSONOptions extends RequestInit {
  /** Milliseconds; ignored when a signal is given. */
  timeout?: number;
}

/** The error fetchJSON throws for a non-2xx answer. */
export type FetchError = Error & { status?: number; body?: unknown };

// The answer is parsed JSON (or the raw text when it isn't JSON); T is what the caller expects back.
export async function fetchJSON<T = unknown>(url: string, opts: FetchJSONOptions = {}): Promise<T> {
  const { timeout = 15000, ...rest } = opts;
  const res = await fetch(url, { ...rest, signal: rest.signal || AbortSignal.timeout(timeout) });
  const text = await res.text();
  let body: unknown;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    body = text;
  }
  if (!res.ok) {
    const b = body as { error?: { message?: string }; detail?: string; title?: string };
    const msg =
      typeof body === 'object' && body ? b.error?.message || b.detail || b.title || JSON.stringify(body) : text;
    const e: FetchError = new Error(`${res.status} ${String(msg).slice(0, 500)}`);
    e.status = res.status;
    e.body = body;
    throw e;
  }
  return body as T;
}

export async function ping(url: string, timeout = 1500): Promise<boolean> {
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(timeout) });
    return res.ok || res.status < 500;
  } catch {
    return false;
  }
}

/** Like truncate, but keeps the start and the end: a command's error is usually at the end. */
export function truncateMiddle(s: unknown, n = 20000): string {
  const str = String(s ?? '');
  if (str.length <= n) return str;
  const head = Math.ceil(n * 0.6);
  return `${str.slice(0, head)}\n…[${str.length - n} characters left out here]…\n${str.slice(str.length - (n - head))}`;
}

export function truncate(s: unknown, n = 20000): string {
  const str = String(s ?? '');
  return str.length > n ? str.slice(0, n) + `\n…[${str.length - n} more characters cut]` : str;
}

// Fill {{name}} placeholders from a values object (dot paths allowed).
export function renderTemplate(tpl: unknown, values: Record<string, unknown>): string {
  return String(tpl ?? '').replace(/\{\{\s*([\w.-]+)\s*\}\}/g, (m, key: string) => {
    const v = key
      .split('.')
      .reduce<unknown>((o, k) => (o == null ? undefined : (o as Record<string, unknown>)[k]), values);
    if (v == null) return m;
    return typeof v === 'string' ? v : JSON.stringify(v, null, 2);
  });
}

export function tmpFile(name: string): string {
  const dir = ensureDir(dataPath('tmp'));
  return path.join(dir, `${Date.now().toString(36)}-${crypto.randomBytes(3).toString('hex')}-${name}`);
}

export async function readText(file: string, max = 400_000): Promise<string> {
  const buf = await fsp.readFile(file);
  return buf.subarray(0, max).toString('utf8');
}

// YAML's double-quoted escapes (JSON's are a subset, so a value written with JSON.stringify reads back
// exactly). An escape YAML doesn't know is kept as it is, backslash and all.
const YAML_ESCAPES: Record<string, string> = {
  '0': '\0',
  a: '\x07',
  b: '\b',
  t: '\t',
  '\t': '\t',
  n: '\n',
  v: '\v',
  f: '\f',
  r: '\r',
  e: '\x1b',
  ' ': ' ',
  '"': '"',
  '/': '/',
  '\\': '\\',
  N: '\x85',
  _: '\xa0',
  L: String.fromCharCode(0x2028),
  P: String.fromCharCode(0x2029),
};
/** One YAML scalar on one line, as its text: "double" and 'single' quotes are decoded, a plain one is trimmed. */
export function yamlScalar(raw: string): string {
  const v = raw.trim();
  if (v.length >= 2 && v.startsWith('"') && v.endsWith('"')) {
    return v.slice(1, -1).replace(/\\(x[0-9a-fA-F]{2}|u[0-9a-fA-F]{4}|U[0-9a-fA-F]{8}|[\s\S])/g, (all, e: string) => {
      if (e.length > 1) {
        const code = parseInt(e.slice(1), 16);
        return code <= 0x10ffff ? String.fromCodePoint(code) : all;
      }
      return YAML_ESCAPES[e] ?? all;
    });
  }
  if (v.length >= 2 && v.startsWith("'") && v.endsWith("'")) return v.slice(1, -1).replace(/''/g, "'");
  return v;
}
// characters YAML may read as line breaks (JSON.stringify leaves them as they are)
const YAML_BREAKS = [0x85, 0x2028, 0x2029];
/** A string as a YAML scalar on one line: plain when that reads back the same, else double-quoted. */
export function yamlString(s: string): string {
  return s === '' || /[:#"'\\\n\r\t]/.test(s) || /^[\s>|[\]{}&*!%@`,?-]/.test(s) || /\s$/.test(s)
    ? JSON.stringify(s).replace(/[^\x00-\x7e]/g, (c) =>
        YAML_BREAKS.includes(c.charCodeAt(0)) ? `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}` : c,
      )
    : s;
}

/** "---\nname: x\ndescription: y\n---\nbody": the values at its start, and the text after them. A value can go on over
 *  indented lines: joined with spaces, or as written after "|". */
export function parseFrontmatter(raw: string): { meta: Record<string, string>; body: string } {
  const text = stripBom(raw);
  const m = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/.exec(text);
  if (!m) return { meta: {}, body: text };
  const meta: Record<string, string> = {};
  const lines = m[1].split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const kv = /^([A-Za-z0-9_-]+)\s*:\s*(.*)$/.exec(lines[i]);
    if (!kv) continue;
    const v = kv[2].trim();
    const more: string[] = [];
    while (i + 1 < lines.length && /^\s+\S/.test(lines[i + 1])) more.push(lines[++i].trim());
    // "key: >-", "key: |" or an empty value: the value is the lines below
    meta[kv[1]] =
      v === '' || /^[>|][+-]?$/.test(v)
        ? more.join(v.startsWith('|') ? '\n' : ' ').trim()
        : yamlScalar([v, ...more].join(' '));
  }
  return { meta, body: text.slice(m[0].length) };
}

/** Waits for all of these to settle, but no longer than ms. True if they all did in time. */
export async function settledWithin(promises: readonly (Promise<unknown> | undefined)[], ms: number): Promise<boolean> {
  if (ms <= 0) return false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      Promise.allSettled(promises).then(() => true),
      new Promise<boolean>((done) => (timer = setTimeout(() => done(false), ms))),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

// One word that looks like a key, token or password: a long unbroken run of letters and digits (- . / only join runs,
// so model ids, UUIDs and paths aren't keys, while a JWT's long parts are), a long base64 key (mixed case and digits,
// slashes allowed, as AWS secret keys have), or a known key prefix with a digit after it (the short prefixes need a
// separator: "skyscrapers2020" isn't a key).
const KEYISH = /^(?=.*\d)(?=.*[a-z])[\w+=~]{20,}$/i;
const BASE64ISH = /^(?=.*\d)(?=.*[a-z])(?=.*[A-Z])[A-Za-z0-9+/]{30,}={0,2}$/;
const KEY_PREFIX =
  /^(?:(?:sk|pk|rk|hf)[-_]|(?:ghp|gho|ghs|github_pat|glpat|xox[abpr]|AKIA|AIza|ya29)[-_.]?)(?=[\w-]*\d)[\w-]{8,}/;
/** One token (no spaces) that looks like a secret. For text, check each word. */
export const looksSecret = (s: string): boolean =>
  KEY_PREFIX.test(s) || BASE64ISH.test(s) || s.split(/[./-]/).some((p) => KEYISH.test(p));

/** One "bytes=a-b" range of a file of this size; null for the whole file (no range, or one we don't serve). */
export function byteRange(
  header: string | undefined,
  size: number,
): { start: number; end: number } | 'unsatisfiable' | null {
  const m = /^bytes=(\d*)-(\d*)$/.exec((header || '').trim());
  if (!m || (!m[1] && !m[2])) return null;
  let start: number;
  let end: number;
  if (!m[1]) {
    // the last N bytes
    start = Math.max(0, size - Number(m[2]));
    end = size - 1;
  } else {
    start = Number(m[1]);
    end = m[2] ? Math.min(Number(m[2]), size - 1) : size - 1;
  }
  if (start >= size || end < start) return 'unsatisfiable';
  return { start, end };
}
