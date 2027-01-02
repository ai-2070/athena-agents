// Auto-save: every project keeps a copy of its agents, teams, routines, layout, team chats, Brain chat,
// agent chats (with each chat's engine session), agent knowledge files, the MEMORY.md of each agent and
// the Brain, the skills it uses and the kept versions of its agents, teams, memories and those skills inside its own folder (<project folder>/.dashboard). A few seconds after
// any change it is saved again. Opening that folder as a project (here or on another PC) restores it.
// Keys and tokens are never written there.
import fs from 'node:fs';
import path from 'node:path';
import { activeProject, bus, listProjects, log, projectsStandIn, takeNewDefaultProject } from './store.ts';
import { updateProject } from './projects.ts';
import { DIR, savedCopy, savedPath, setCopyAside } from './savedcopy.ts';
import type { SavedProjectFile } from './savedcopy.ts';
import { savedOpacity } from '../shared/look.ts';
import {
  UnreadableFile,
  dataPath,
  ensureDir,
  exists,
  isPlainDir,
  readJSON,
  readJSONStrict,
  readPlain,
  sameFolder,
  uid,
  writeJSON,
} from './util.ts';
import { cleanAutomation, cleanAutomations } from './automations/clean.ts';
import {
  VERSIONS_KEPT,
  keepVersion,
  withActor,
  canonical,
  versionFilesDir,
  checkVersion,
  cleanAgentVersion,
  cleanTeamVersion,
} from './versions.ts';
import {
  getSkill,
  forgetSkill,
  isSkillSlug,
  skillDir,
  skillVersionsDir,
  skillFromText,
  skillExtraFiles,
  skillFilesHash,
  copySkillFiles,
  skillVersionItem,
  SKILL_BODY_MAX,
} from './skills.ts';
import type { SkillVersionItem } from './skills.ts';
import { cleanMemoryVersion, isMemoryOwner, putMemory, MEMORY_FILE, MEMORY_MAX } from './memory.ts';
import { agentOwnerOf, isOwner as isVectorMemoryOwner, putRecords } from './memories/records.ts';
import { markIndexStale } from './memories/sqlite.ts';
import { clearKnowledgeCache } from './knowledge.ts';
import type { Version } from './versions.ts';
import { getWorld, worldDir, WORLD_ID } from './voxel/store.ts';
import { setLink, usedBy } from './voxel/link.ts';
import { WORLD_MD_MAX } from './voxel/worldmd.ts';
import { rebase } from './backup.ts';
import { PAST_DIR } from './pastchats.ts';
import { restoredTasks } from './tasks.ts';
import { restoredBoard } from './taskboard.ts';
import type {
  Agent,
  Automation,
  Chat,
  Project,
  RestoreResult,
  Routine,
  SaveStatus,
  Team,
  VoxelWorld,
} from '../shared/types.ts';

// (the shapes the page reads: shared/types.ts)
export type { RestoreResult, SaveStatus };
export { peek } from './savedcopy.ts';

const FORMAT = 1;
const KNOWLEDGE_CAP = 50 * 1024 * 1024; // don't copy more than 50 MB of knowledge files
const CHATS_CAP = 200 * 1024 * 1024; // nor more than 200 MB of agent chats
const VERSIONS_CAP = 50 * 1024 * 1024; // nor more than 50 MB of agent and team versions
const SKILLS_CAP = 50 * 1024 * 1024; // nor more than 50 MB of skills (with their files and versions)
const MEMORY_CAP = 20 * 1024 * 1024; // nor more than 20 MB of MEMORY.md files
const VECTOR_MEMORY_CAP = 50 * 1024 * 1024; // nor more than 50 MB of vector memory's records (never its index)
const WORLD_CAP = 300 * 1024 * 1024; // nor more than 300 MB of voxel world
const MARKS_CAP = 100 * 1024 * 1024; // nor more than 100 MB of team pictures and models (or of agent pictures)
// The versioned collections (data/projects/<id>/versions/<kind>/<item id>/<version id>.json)
const VERSIONED = ['agents', 'workflows', 'memory', 'automations'] as const;
const saved = new Map<string, SaveStatus>(); // projectId -> { at, error }
const timers = new Map<string, ReturnType<typeof setTimeout>>();
// projects not saved into their folder until the next start: another one's copy is in it (adoptSavedFolder)
const held = new Set<string>();

const projectDir = (id: string, ...p: string[]) => dataPath('projects', id, ...p);
// Plain .json files only: a link (agents/x.json -> data/secrets.json, or anywhere on the PC) would be
// read through and land in the project folder, which may be shared or pushed to GitHub.
// The folder itself too: agents/ as a link to a folder elsewhere would list that folder's files.
const jsonFiles = (dir: string): string[] => {
  if (!isPlainDir(dir)) return [];
  try {
    return fs
      .readdirSync(dir, { withFileTypes: true })
      .filter((e) => e.isFile() && e.name.endsWith('.json'))
      .map((e) => e.name);
  } catch {
    return [];
  }
};
const readAll = <T>(dir: string): T[] =>
  jsonFiles(dir)
    .map((n) => readJSON<T>(path.join(dir, n)))
    .filter((x): x is T => Boolean(x));

// For a save: a file that can't be read stops it (UnreadableFile), so the folder keeps its good copy of that file, and
// the older copies kept beside it aren't pushed out by incomplete ones. (A blank file too: a power cut leaves those.)
const mustRead = (file: string): unknown => {
  const value = readJSONStrict<unknown>(file, null);
  if (value === null && exists(file)) throw new UnreadableFile(file);
  return value;
};
const allOf = <T>(dir: string): T[] =>
  jsonFiles(dir)
    .map((n) => mustRead(path.join(dir, n)) as T | null)
    .filter((x): x is T => Boolean(x));
const plainOf = (file: string, fallback: unknown): unknown => {
  try {
    if (!fs.lstatSync(file).isFile()) return fallback;
  } catch {
    return fallback;
  }
  return mustRead(file) ?? fallback;
};
const unreadable = (file: string): boolean => {
  try {
    return readJSONStrict<unknown>(file, null) === null;
  } catch {
    return true;
  }
};

// Refuse to write through a link anywhere from base down to target (a crafted project folder could
// point .dashboard/... at another file).
function noLinks(base: string, target: string) {
  let p = base;
  for (const part of ['', ...path.relative(base, target).split(path.sep)]) {
    p = path.join(p, part);
    let st: fs.Stats;
    try {
      st = fs.lstatSync(p);
    } catch {
      return; // not there yet, so nothing below it is a link either
    }
    if (st.isSymbolicLink()) throw new Error(`${p} is a link; not saving through it.`);
  }
}

// Remove what's in dir but no longer in keep (deleted at the source). With base, refuse when dir or a
// folder above it (up to base) is a link: pruning would delete files wherever it points.
function prune(dir: string, keep: Set<string>, base?: string) {
  if (base) noLinks(base, dir);
  let list: string[] = [];
  try {
    list = fs.readdirSync(dir);
  } catch {
    return;
  }
  for (const n of list) if (!keep.has(n)) fs.rmSync(path.join(dir, n), { recursive: true, force: true });
}

function copyTree(
  from: string,
  to: string,
  budget: number,
  // json: the files are the dashboard's own, so a damaged one doesn't take the place of a good copy
  { base, mirror = false, json = false }: { base?: string; mirror?: boolean; json?: boolean } = {},
): number {
  let used = 0;
  const walk = (src: string, dst: string) => {
    let st: fs.Stats;
    try {
      st = fs.lstatSync(src);
    } catch {
      return;
    }
    // A linked folder is left out like a linked file (below the top, readdir's entries already say so):
    // it could point anywhere on the PC. Mirrored, so a copy saved before it was a link goes too.
    let list: fs.Dirent[] = [];
    if (!st.isSymbolicLink()) {
      try {
        list = fs.readdirSync(src, { withFileTypes: true });
      } catch {
        return;
      }
    }
    if (base) noLinks(base, dst);
    if (mirror) prune(dst, new Set(list.map((e) => e.name)), base);
    for (const e of list) {
      const a = path.join(src, e.name);
      const b = path.join(dst, e.name);
      if (e.isDirectory()) walk(a, b);
      else if (e.isFile()) {
        const st = fs.statSync(a);
        if (used + st.size > budget) continue;
        used += st.size;
        // skip files that haven't changed: a copy takes its file's time, so the same size and the same time is the
        // same file (a newer copy is no proof: a file put back from elsewhere can be older and still different)
        try {
          const old = fs.statSync(b);
          if (old.size === st.size && Math.abs(old.mtimeMs - st.mtimeMs) < 1) continue;
          if (json && unreadable(a)) continue;
        } catch {
          /* new file */
        }
        if (base) noLinks(base, b);
        ensureDir(path.dirname(b));
        fs.copyFileSync(a, b);
        try {
          fs.utimesSync(b, st.atime, st.mtime);
        } catch {
          /* copied; it is only compared again next time */
        }
      }
    }
  };
  walk(from, to);
  return used;
}

// Write the project's copy into its folder now.
export function saveProject(id: string): SaveStatus | null {
  const all = listProjects();
  const p = all.find((x) => x.id === id);
  if (!p || !exists(p.brainPath)) return null;
  // (projects.json can't be read: this isn't known to be the project that folder belongs to)
  if (projectsStandIn() || held.has(id)) return null;
  // (two projects made on one folder before that was refused: the first keeps it, the other never saves over it)
  if (all.find((x) => sameFolder(x.brainPath, p.brainPath))?.id !== p.id) return null;
  try {
    const out = path.join(p.brainPath, DIR);
    noLinks(out, out);
    ensureDir(out);
    const agents = allOf<Agent>(projectDir(id, 'agents'));
    const teams = allOf<Team>(projectDir(id, 'workflows'));
    const routines = allOf<Routine>(projectDir(id, 'routines'));
    const automations = allOf<Automation>(projectDir(id, 'automations'));
    const file = path.join(out, 'project.json');
    noLinks(out, file);
    // Fewer agents, teams, routines or automations than last time: keep the old copy as a backup first (last 10 kept).
    const prev = readJSON<Partial<SavedProjectFile>>(file, null);
    if (
      prev &&
      ((prev.agents || []).length > agents.length ||
        (prev.teams || []).length > teams.length ||
        (prev.routines || []).length > routines.length ||
        (prev.automations || []).length > automations.length)
    ) {
      const bdir = path.join(out, 'backups');
      const bfile = path.join(
        bdir,
        `project-${new Date(prev.savedAt || Date.now()).toISOString().replace(/[:.]/g, '-')}.json`,
      );
      noLinks(out, bfile);
      ensureDir(bdir);
      fs.copyFileSync(file, bfile);
      const old = fs
        .readdirSync(bdir)
        .filter((n) => n.endsWith('.json'))
        .sort();
      for (const n of old.slice(0, Math.max(0, old.length - 10))) fs.rmSync(path.join(bdir, n), { force: true });
    }
    writeJSON<SavedProjectFile>(file, {
      format: FORMAT,
      app: 'my-dashboard',
      savedAt: Date.now(),
      project: {
        name: p.name,
        description: p.description || '',
        repo: p.repo || '',
        skills: p.skills || [],
        brainPath: p.brainPath,
        backgroundOpacity: p.backgroundOpacity,
        mapDotsOpacity: p.mapDotsOpacity,
        ...(p.vectorMemory ? { vectorMemory: true } : {}),
      },
      agents,
      teams,
      routines,
      automations,
      layout: plainOf(projectDir(id, 'layout.json'), {}),
      brainChat: plainOf(projectDir(id, 'brain-chat.json'), { messages: [] }),
      tasks: plainOf(projectDir(id, 'tasks.json'), { tasks: [] }),
      board: plainOf(projectDir(id, 'board.json'), { tasks: [] }),
    });
    // team chat threads and the files you gave agents as knowledge (mirrored: what's deleted here goes there too)
    copyTree(projectDir(id, 'teamchats'), path.join(out, 'teamchats'), Infinity, {
      base: out,
      mirror: true,
      json: true,
    });
    // the Brain's and the teams' past conversations (pastchats.ts)
    copyTree(projectDir(id, PAST_DIR), path.join(out, PAST_DIR), CHATS_CAP, { base: out, mirror: true });
    // agent chats: chats/<agent id>/<chat id>.json, the visible history plus the engine's memory (sessionId, llm)
    copyTree(projectDir(id, 'chats'), path.join(out, 'chats'), CHATS_CAP, { base: out, mirror: true, json: true });
    copyTree(projectDir(id, 'knowledge'), path.join(out, 'knowledge'), KNOWLEDGE_CAP, { base: out, mirror: true });
    // the teams' pictures and 3D models (team-marks/<team id>.<ext>)
    copyTree(projectDir(id, 'team-marks'), path.join(out, 'team-marks'), MARKS_CAP, { base: out, mirror: true });
    // the agents' pictures (agent-pictures/<agent id>.<ext>)
    copyTree(projectDir(id, 'agent-pictures'), path.join(out, 'agent-pictures'), MARKS_CAP, {
      base: out,
      mirror: true,
    });
    // memory/<agent id or "brain">/MEMORY.md
    copyTree(projectDir(id, 'memory'), path.join(out, 'memory'), MEMORY_CAP, { base: out, mirror: true });
    // vector memory's records: vector-memory/brain.json, agents/<id>.json, teams/<id>.json
    copyTree(projectDir(id, 'vector-memory'), path.join(out, 'vector-memory'), VECTOR_MEMORY_CAP, {
      base: out,
      mirror: true,
    });
    // the kept versions of agents, teams and memories (and of deleted ones, so they can be brought back there too)
    let left = VERSIONS_CAP;
    for (const kind of VERSIONED)
      left -= copyTree(projectDir(id, 'versions', kind), path.join(out, 'versions', kind), left, {
        base: out,
        mirror: true,
      });
    if (exists(path.join(out, 'versions'))) prune(path.join(out, 'versions'), new Set(VERSIONED), out);
    // the skills the project uses, with their files and versions (skills it stopped using are dropped)
    const used = skillsUsed(id);
    let skillBudget = SKILLS_CAP;
    for (const slug of used) {
      skillBudget -= copyTree(skillDir(slug), path.join(out, 'skills', slug), skillBudget, { base: out, mirror: true });
      skillBudget -= copyTree(skillVersionsDir(slug), path.join(out, 'skill-versions', slug), skillBudget, {
        base: out,
        mirror: true,
      });
    }
    for (const sub of ['skills', 'skill-versions'])
      if (exists(path.join(out, sub))) prune(path.join(out, sub), new Set(used), out);
    saveWorldCopy(p, out);
    noLinks(out, path.join(out, 'README.txt'));
    fs.writeFileSync(
      path.join(out, 'README.txt'),
      'Athena Agents keeps this project\'s agents, teams, chats, knowledge, memories (MEMORY.md), the skills it uses and their earlier versions here (auto-saved).\nOpen this folder as a project in the dashboard ("Open a folder…") to load them again.\nNo keys or passwords are stored here.\n',
    );
    saved.set(id, { at: Date.now(), agents: agents.length, teams: teams.length });
    return saved.get(id) ?? null;
  } catch (e) {
    saved.set(id, { at: Date.now(), error: (e as Error).message });
    return saved.get(id) ?? null;
  }
}

const firstAsk = new Map<string, number>();
export function saveSoon(id: string = activeProject().id, ms = 2500) {
  // keep pushing the save back while things change, but never more than 15 s
  if (!firstAsk.has(id)) firstAsk.set(id, Date.now());
  const wait = Math.max(0, Math.min(ms, firstAsk.get(id)! + 15_000 - Date.now()));
  clearTimeout(timers.get(id));
  timers.set(
    id,
    setTimeout(() => {
      timers.delete(id);
      firstAsk.delete(id);
      saveProject(id);
    }, wait),
  );
}

export function saveStatus(id: string = activeProject().id): SaveStatus | null {
  return saved.get(id) || null;
}

// Load a saved copy into a project that has no agents yet (a folder you just opened).
export function restoreInto(id: string, folder: string): RestoreResult | null {
  const copy = savedCopy(folder);
  if (copy.state !== 'saved') return null;
  const j = copy.file;
  if (jsonFiles(projectDir(id, 'agents')).length) return null; // never overwrite a project that has agents
  const safe = (x: { id?: unknown } | null | undefined) => typeof x?.id === 'string' && /^[\w.-]+$/.test(x.id);
  // folders inside the folder it was saved from are this folder's now (a copy mustn't work in the original)
  const move = movedAgent(j.project?.brainPath, folder);
  for (const a of (j.agents || []).filter(safe)) writeJSON(projectDir(id, 'agents', `${a.id}.json`), move(a));
  for (const t of (j.teams || []).filter(safe)) writeJSON(projectDir(id, 'workflows', `${t.id}.json`), t);
  for (const r of (j.routines || []).filter(safe)) writeJSON(projectDir(id, 'routines', `${r.id}.json`), r);
  // (off: a folder from someone else mustn't start work by itself)
  for (const a of cleanAutomations(j.automations)) writeJSON(projectDir(id, 'automations', `${a.id}.json`), a);
  if (j.layout) writeJSON(projectDir(id, 'layout.json'), j.layout);
  if (j.brainChat) writeJSON(projectDir(id, 'brain-chat.json'), j.brainChat);
  if (j.tasks) writeJSON(projectDir(id, 'tasks.json'), restoredTasks(j.tasks));
  if (j.board) writeJSON(projectDir(id, 'board.json'), restoredBoard(j.board));
  for (const n of jsonFiles(savedPath(folder, 'teamchats') || '')) {
    const src = savedPath(folder, 'teamchats', n);
    if (!src || !fs.lstatSync(src).isFile()) continue;
    ensureDir(projectDir(id, 'teamchats'));
    fs.copyFileSync(src, projectDir(id, 'teamchats', n));
  }
  // (copyTree skips links below this folder: a linked file or folder isn't a plain file or folder)
  const knowledge = savedPath(folder, 'knowledge');
  if (knowledge) {
    copyTree(knowledge, projectDir(id, 'knowledge'), KNOWLEDGE_CAP * 4);
    clearKnowledgeCache();
  }
  const marks = savedPath(folder, 'team-marks');
  if (marks) copyTree(marks, projectDir(id, 'team-marks'), MARKS_CAP * 2);
  const pictures = savedPath(folder, 'agent-pictures');
  if (pictures) copyTree(pictures, projectDir(id, 'agent-pictures'), MARKS_CAP * 2);
  const past = savedPath(folder, PAST_DIR);
  if (past) copyTree(past, projectDir(id, PAST_DIR), CHATS_CAP);
  restoreMemory(folder, id);
  restoreVectorMemory(folder, id);
  // a copy of a folder (the one it was saved from is still there) starts its own engine sessions: the two
  // mustn't carry on in one conversation. A folder moved, or opened again, keeps them.
  const from = typeof j.project?.brainPath === 'string' ? j.project.brainPath : '';
  const copied = !!from && exists(from) && !sameFolder(from, folder);
  const chatCount = restoreChats(
    folder,
    id,
    (j.agents || []).filter(safe).map((a) => a.id as string),
    copied,
  );
  const versionCount = restoreVersions(folder, id, move);
  const skills = restoreSkills(folder, j.project?.name || path.basename(folder));
  restoreWorld(folder, id);
  log(
    'project',
    `Loaded ${(j.agents || []).length} agents, ${(j.teams || []).length} teams, ${chatCount} chats, ${skills.added.length} skills and ${versionCount} earlier versions from ${folder}`,
  );
  return {
    agents: (j.agents || []).length,
    teams: (j.teams || []).length,
    chats: chatCount,
    versions: versionCount,
    skills,
    project: j.project || {},
  };
}

// An agent's workspace and knowledge folders inside the folder it was saved from (from), moved to the same
// place in this one (to). Folders elsewhere stay as they are.
function movedAgent(from: string | undefined, to: string): (a: Agent) => Agent {
  if (!from) return (a) => a;
  const move = (p: unknown) => (typeof p === 'string' && p ? (rebase(p, from, to) ?? p) : p);
  return (a) => {
    const out: Agent = { ...a };
    if (typeof out.workspace === 'string' && out.workspace) out.workspace = String(move(out.workspace));
    if (out.knowledge && Array.isArray(out.knowledge.folders))
      out.knowledge = { ...out.knowledge, folders: out.knowledge.folders.map((f) => String(move(f))) };
    return out;
  };
}

// A fresh data folder (a new install, or the desktop app next to the browser version) makes a default project
// in the same "My workspace" folder an earlier one may have saved into. Load that copy first: the first auto-save
// would otherwise write the empty project over it and drop its skills and world.
export function adoptSavedFolder(id: string): RestoreResult | null {
  const p = listProjects().find((x) => x.id === id);
  // (one that can't be loaded is moved aside, whole: this project would be saved over it)
  if (p && savedCopy(p.brainPath).state === 'unreadable') {
    try {
      const aside = setCopyAside(p.brainPath);
      log(
        'error',
        `The project saved in ${p.brainPath} can't be read, so a new one starts there. The saved one is kept in ${aside}.`,
      );
    } catch (e) {
      held.add(id);
      log(
        'error',
        `The project saved in ${p.brainPath} can't be read or moved aside, so this project isn't saved into that folder: ${(e as Error).message}`,
      );
    }
  }
  const restored = p ? restoreInto(id, p.brainPath) : null;
  if (!restored) return null;
  const { description, skills } = restored.project;
  updateProject(id, {
    ...(!p?.description && typeof description === 'string' && description ? { description } : {}),
    ...(Array.isArray(skills) && skills.length ? { skills } : {}),
    ...savedOpacity(restored.project),
    ...(restored.project.vectorMemory === true ? { vectorMemory: true } : {}),
  });
  return restored;
}

// Versions saved in <folder>/.dashboard/<parts>/<item id>/: each checked to be a plain file inside the
// folder and a version (item checked by `check`), put back under the item and id it was saved as
// (whatever the file itself claims). Newest first, at most VERSIONS_KEPT.
function savedVersions<T>(
  folder: string,
  parts: string[],
  itemId: string,
  check: (item: Record<string, unknown>) => T | null,
): Version<T>[] {
  const dir = savedPath(folder, ...parts, itemId);
  if (!dir) return [];
  const out: Version<T>[] = [];
  for (const name of jsonFiles(dir)) {
    const vid = name.slice(0, -'.json'.length);
    const file = savedPath(folder, ...parts, itemId, name);
    if (!/^[\w-]+$/.test(vid) || !file || !fs.lstatSync(file).isFile()) continue;
    const v = checkVersion(readJSON<unknown>(file, null), vid, check);
    if (v) out.push(v);
  }
  return out.sort((a, b) => b.at - a.at).slice(0, VERSIONS_KEPT);
}

// Folder names in <folder>/.dashboard/<parts> that are real folders inside it.
function savedDirs(folder: string, parts: string[], ok: (name: string) => boolean): string[] {
  const root = savedPath(folder, ...parts);
  if (!root) return [];
  try {
    return fs
      .readdirSync(root, { withFileTypes: true })
      .filter((e) => e.isDirectory() && ok(e.name) && savedPath(folder, ...parts, e.name))
      .map((e) => e.name);
  } catch {
    return [];
  }
}

// The kept versions of agents and teams. Versions of agents and teams that were deleted come back too:
// they show in Recently deleted.
function restoreVersions(folder: string, id: string, move: (a: Agent) => Agent): number {
  let n = 0;
  for (const kind of VERSIONED) {
    for (const itemId of savedDirs(folder, ['versions', kind], (x) => /^[\w.-]+$/.test(x) && !x.startsWith('.'))) {
      const agentVersion = (item: Record<string, unknown>) => {
        const a = cleanAgentVersion(item, itemId);
        return a ? move(a as unknown as Agent) : null;
      };
      const check = (item: Record<string, unknown>) =>
        kind === 'agents'
          ? agentVersion(item)
          : kind === 'workflows'
            ? cleanTeamVersion(item, itemId)
            : kind === 'automations'
              ? cleanAutomation(item, itemId)
              : isMemoryOwner(itemId)
                ? cleanMemoryVersion(item, itemId)
                : null;
      for (const v of savedVersions<unknown>(folder, ['versions', kind], itemId, check)) {
        writeJSON(projectDir(id, 'versions', kind, itemId, `${v.id}.json`), v);
        n++;
      }
    }
  }
  return n;
}

// Each saved MEMORY.md (the Brain's and every agent's): a plain file inside the folder, put back under
// the owner it was saved as.
function restoreMemory(folder: string, id: string): number {
  let n = 0;
  for (const owner of savedDirs(folder, ['memory'], isMemoryOwner)) {
    const file = savedPath(folder, 'memory', owner, MEMORY_FILE);
    if (!file || !exists(file)) continue;
    const st = fs.lstatSync(file);
    if (!st.isFile() || st.size > MEMORY_MAX * 4) continue;
    if (putMemory(id, owner, fs.readFileSync(file, 'utf8'))) n++;
  }
  return n;
}

// Vector memory's records: plain files inside the folder, each put back under the owner its name says (the search
// index is made again from them when vector memory next opens).
function restoreVectorMemory(folder: string, id: string): number {
  let n = 0;
  const one = (owner: string, ...parts: string[]) => {
    const file = savedPath(folder, 'vector-memory', ...parts);
    if (!file || !exists(file) || !isVectorMemoryOwner(owner)) return;
    const st = fs.lstatSync(file);
    if (!st.isFile() || st.size > VECTOR_MEMORY_CAP) return;
    if (putRecords(id, owner, readJSON<unknown>(file, null))) n++;
  };
  one('brain', 'brain.json');
  for (const name of jsonFiles(savedPath(folder, 'vector-memory', 'agents') || '')) {
    // (agents/brain.json or agents/team:x.json would write over the Brain's or a team's)
    const owner = agentOwnerOf(name.slice(0, -5));
    if (owner) one(owner, 'agents', name);
  }
  for (const name of jsonFiles(savedPath(folder, 'vector-memory', 'teams') || ''))
    one(`team:${name.slice(0, -5)}`, 'teams', name);
  // (an index open on the project takes them before it is next searched)
  if (n) markIndexStale(id);
  return n;
}

// ---------- skills ----------
// Skills live in one library for every project, so a project folder carries the ones its project uses:
// given to the project, a team or an agent, or mentioned in a routine.
function skillsUsed(id: string): string[] {
  return skillRefs(id).filter((slug) => getSkill(slug));
}
// Every skill the project names (whether or not it still exists).
function skillRefs(id: string): string[] {
  const p = listProjects().find((x) => x.id === id);
  const slugs = [
    ...(p?.skills || []),
    ...readAll<Agent>(projectDir(id, 'agents')).flatMap((a) => a.skills || []),
    ...readAll<Team>(projectDir(id, 'workflows')).flatMap((t) => t.skills || []),
    ...readAll<Routine>(projectDir(id, 'routines')).flatMap((r) =>
      (r.mentions || []).filter((m) => m.kind === 'skill').map((m) => m.id),
    ),
  ];
  return [...new Set(slugs)].filter((slug) => isSkillSlug(slug));
}

// A skill changed (or several, or was deleted): every project that uses it, or has a copy of it in its
// folder, saves again, not only the open one (skills are shared by all projects).
export function projectsWithSkills(slugs: string[]): string[] {
  return listProjects()
    .filter((p) => {
      const refs = skillRefs(p.id);
      return slugs.some((slug) => refs.includes(slug) || exists(path.join(p.brainPath, DIR, 'skills', slug)));
    })
    .map((p) => p.id);
}

// Skills the library doesn't have yet are added (with their files and versions). One it has is never
// changed: when the folder's copy is different, that copy is kept as one of its versions, to restore by hand.
function restoreSkills(folder: string, projectName: string): { added: string[]; kept: string[] } {
  const added: string[] = [];
  const kept: string[] = [];
  let budget = SKILLS_CAP * 4;
  for (const slug of savedDirs(folder, ['skills'], isSkillSlug)) {
    const src = savedPath(folder, 'skills', slug);
    const md = savedPath(folder, 'skills', slug, 'SKILL.md');
    if (!src || !md || !exists(md) || !fs.lstatSync(md).isFile()) continue;
    const have = getSkill(slug);
    if (have) {
      // the same when its SKILL.md and its extra files are (links in the folder's copy are skipped)
      const theirs: SkillVersionItem = {
        ...skillFromText(fs.readFileSync(md, 'utf8').slice(0, SKILL_BODY_MAX * 2), slug),
        files: skillExtraFiles(src),
        filesHash: skillFilesHash(src),
      };
      const ours: SkillVersionItem = {
        slug,
        name: have.name,
        description: have.description,
        body: have.body.trim(),
        files: skillExtraFiles(skillDir(slug)),
        filesHash: skillFilesHash(skillDir(slug)),
      };
      if (canonical(theirs, ['files']) === canonical(ours, ['files'])) continue;
      const v = withActor('you', () => keepVersion(skillVersionsDir(slug), theirs, ours), {
        force: true,
        note: `the copy saved in the project "${projectName}"`,
      });
      // its files go with it, so restoring it brings them
      if (v && theirs.files?.length) copySkillFiles(src, versionFilesDir(skillVersionsDir(slug), v.id));
      kept.push(have.name);
      continue;
    }
    // (copyTree skips links below the skill's folder)
    budget -= copyTree(src, skillDir(slug), budget);
    forgetSkill(slug);
    if (!getSkill(slug)) {
      fs.rmSync(skillDir(slug), { recursive: true, force: true });
      continue;
    }
    for (const v of savedVersions(folder, ['skill-versions'], slug, skillVersionItem(slug))) {
      writeJSON(path.join(skillVersionsDir(slug), `${v.id}.json`), v);
      // and the files kept with it (a deleted version's)
      const files = savedPath(folder, 'skill-versions', slug, `files-${v.id}`);
      if (files && exists(files) && fs.lstatSync(files).isDirectory())
        budget -= copyTree(files, versionFilesDir(skillVersionsDir(slug), v.id), budget);
    }
    added.push(getSkill(slug)!.name);
  }
  if (added.length)
    log(
      'skill',
      `Added ${added.length} skill${added.length === 1 ? '' : 's'} from the project folder: ${added.join(', ')}`,
    );
  return { added, kept };
}

// The saved chats of the restored agents. Each is checked to be a plain file inside the folder and a
// chat, and is put back under the agent and id it was saved as (whatever the file itself claims).
function restoreChats(folder: string, id: string, agentIds: string[], copied = false): number {
  let n = 0;
  for (const agentId of agentIds) {
    if (!/^[\w-]+$/.test(agentId)) continue;
    const dir = savedPath(folder, 'chats', agentId);
    if (!dir) continue;
    for (const name of jsonFiles(dir)) {
      const chatId = name.slice(0, -'.json'.length);
      const file = savedPath(folder, 'chats', agentId, name);
      if (!/^[\w-]+$/.test(chatId) || !file || !fs.lstatSync(file).isFile()) continue;
      const c = readJSON<Partial<Chat>>(file, null);
      if (!c || !Array.isArray(c.items)) {
        // (the next save takes chats the project doesn't have out of the folder: a damaged one is kept)
        const kept = path.join(folder, DIR, 'backups', 'damaged-chats', agentId, name);
        noLinks(path.join(folder, DIR), kept);
        ensureDir(path.dirname(kept));
        fs.copyFileSync(file, kept);
        log('project', `A chat saved in ${folder} can't be read and was left out. It is kept in ${kept}.`);
        continue;
      }
      const { _deleted, ...chat } = c;
      const session = copied && chat.sessionId ? { sessionId: null, reseed: true } : {};
      writeJSON(projectDir(id, 'chats', agentId, name), { ...chat, ...session, id: chatId, agentId });
      n++;
    }
  }
  return n;
}

// ---------- the voxel world ----------
// <folder>/.dashboard/world/: the world the project uses (its voxels, WORLD.md and its versions; the undo
// history stays in the data folder), and link.json saying how the project uses it.
const WORLD_PARTS = ['world.json', 'WORLD.md', 'objects', 'prefabs', 'versions', 'link.json'];
function saveWorldCopy(p: Project, out: string): void {
  const dst = path.join(out, 'world');
  const w = p.world ? getWorld(p.world.id) : null;
  noLinks(out, dst);
  if (!w || !p.world) {
    fs.rmSync(dst, { recursive: true, force: true });
    return;
  }
  ensureDir(dst);
  let left = WORLD_CAP;
  for (const sub of ['objects', 'prefabs', path.join('versions', 'world-md')])
    left -= copyTree(worldDir(w.id, sub), path.join(dst, sub), left, { base: out, mirror: true });
  for (const f of ['world.json', 'WORLD.md']) {
    const src = worldDir(w.id, f);
    const to = path.join(dst, f);
    noLinks(out, to);
    if (fs.existsSync(src) && fs.lstatSync(src).isFile()) fs.copyFileSync(src, to);
    else fs.rmSync(to, { force: true });
  }
  noLinks(out, path.join(dst, 'link.json'));
  writeJSON(path.join(dst, 'link.json'), { id: w.id, mode: p.world.mode, name: w.name });
  prune(dst, new Set(WORLD_PARTS), out);
}

/** The world saved in a folder: linked again when this PC has it, else made again from the files. */
function restoreWorld(folder: string, id: string): boolean {
  const file = savedPath(folder, 'world', 'world.json');
  const saved = file ? readPlain<Partial<VoxelWorld> | null>(file, null) : null;
  if (!saved || typeof saved.id !== 'string' || !WORLD_ID.test(saved.id)) return false;
  const fromFiles = (wid: string) => {
    for (const sub of ['objects', 'prefabs']) {
      const from = savedPath(folder, 'world', sub);
      if (from) copyTree(from, worldDir(wid, sub), WORLD_CAP * 2);
    }
    const versions = savedPath(folder, 'world', 'versions', 'world-md');
    if (versions) copyTree(versions, worldDir(wid, 'versions', 'world-md'), WORLD_CAP);
    const md = savedPath(folder, 'world', 'WORLD.md');
    // (an empty world has no objects to have made its folder)
    ensureDir(worldDir(wid));
    if (md && fs.lstatSync(md).isFile() && fs.statSync(md).size <= WORLD_MD_MAX * 2)
      fs.copyFileSync(md, worldDir(wid, 'WORLD.md'));
    writeJSON(worldDir(wid, 'world.json'), { ...saved, id: wid, homeProject: id });
  };
  const linkFile = savedPath(folder, 'world', 'link.json');
  const wasShared = (linkFile ? readPlain<{ mode?: unknown } | null>(linkFile, null) : null)?.mode === 'shared';
  const wid = saved.id;
  if (!getWorld(wid)) {
    fromFiles(wid);
    setLink(id, { id: wid, mode: 'own' });
  } else if (!usedBy(wid).some((x) => x !== id)) setLink(id, { id: wid, mode: 'own' });
  else if (wasShared) setLink(id, { id: wid, mode: 'shared' });
  else {
    // another project here builds in that world, and this one had it as its own (the same folder opened
    // twice, or a copy of it): it gets its own world from the files, so the two don't build in each other's
    const fresh = uid('w');
    fromFiles(fresh);
    setLink(id, { id: fresh, mode: 'own' });
  }
  return true;
}

// Save after anything in the project changes.
const WATCH = new Set([
  'agents',
  'workflows',
  'routines',
  'automations',
  'tasks',
  'board',
  'layout',
  'team',
  'knowledge',
  'memory',
  'memories',
  'brain-chat',
  'brain-threads',
  'chats',
  'skills',
]);
export function startAutoSave() {
  const fresh = takeNewDefaultProject();
  if (fresh) adoptSavedFolder(fresh.id);
  bus.on('event', (ev) => {
    // an event that names its project (an agent chat) saves that one, even if another is open now
    if ((ev.type === 'world' || ev.type === 'world-md') && typeof ev.world === 'string') {
      // a world can be shared: every project using it saves
      for (const id of new Set([activeProject().id, ...usedBy(ev.world)])) saveSoon(id);
    } else if (ev.type === 'world' && typeof ev.project === 'string') {
      // a project pointed at another world (or none): that project saves, open or not
      saveSoon(ev.project);
    } else if (ev.type === 'projects') {
      // a project's name, description, skills or look changed (the list doesn't say which): each saves, in a moment
      for (const p of listProjects()) saveSoon(p.id, 2000);
    } else if (ev.type === 'skills') {
      const slugs = [ev.slug, ...(Array.isArray(ev.installed) ? ev.installed : [])].filter(
        (x): x is string => typeof x === 'string',
      );
      for (const id of new Set([activeProject().id, ...projectsWithSkills(slugs)])) saveSoon(id);
    } else if (WATCH.has(ev.type)) saveSoon(typeof ev.project === 'string' ? ev.project : activeProject().id);
    else if (ev.type === 'project') saveSoon(activeProject().id, 500);
  });
  // and every 5 minutes, for anything that changed without an event (e.g. knowledge files)
  setInterval(() => saveProject(activeProject().id), 5 * 60_000).unref?.();
  // first save for every project, so each folder has its copy
  setTimeout(() => {
    for (const p of listProjects()) saveProject(p.id);
  }, 4000);
}
