// Backups: one file with everything in a project (agents, teams, routines, layout, chats, knowledge
// files, MEMORY.md files, logo and background, PROJECT.md and notes, its voxel world, its Station scene with some of its versions, and the kept versions of its agents, teams and memories) plus every skill in
// the library with its versions, every saved preset and the prefab library. Written
// to <home>/Athena Agents Backups on Windows, macOS and Linux. Drop one into "New project > From
// backup" to get it all back as a new project, here or on another PC. Keys and tokens are never in it.
//
// The file: a first line naming the format, a second line with a short JSON summary (so the page can
// show what's inside without reading it all), then the full backup as gzipped JSON.
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import {
  DATA,
  HOME,
  dataPath,
  ensureDir,
  exists,
  insideRoots,
  isInside,
  isPlainDir,
  readJSON,
  readJSONStrict,
  sameFolder,
  slugify,
  stripBom,
  writeJSON,
} from './util.ts';
import { listProjects, emit, log, withProject } from './store.ts';
import { cleanAttachments, safeUploadsRoot } from './uploads.ts';
import {
  BACKGROUND_EXT,
  MODEL_EXT,
  createProject,
  projectsRoot,
  removeProject,
  setBackground,
  setLogo,
  setModel,
  updateProject,
} from './projects.ts';
import { forgetSkill, isSkillSlug, skillsLibrary, skillDir, skillVersionsDir, skillVersionItem } from './skills.ts';
import { cleanAutomation, cleanAutomations } from './automations/clean.ts';
import {
  checkVersion,
  listVersions,
  pruneVersions,
  versionFilesDir,
  cleanAgentVersion,
  cleanTeamVersion,
} from './versions.ts';
import type { Version } from './versions.ts';
import { cleanMemoryVersion, isMemoryOwner, putMemory } from './memory.ts';
import { agentOwnerOf, putRecords } from './memories/records.ts';
import { closeIndex } from './memories/sqlite.ts';
import type { Preset } from './presets.ts';
import { getWorld, newWorld, worldDir } from './voxel/store.ts';
import { setLink } from './voxel/link.ts';
import { libraryEntries, putLibraryEntry } from './voxel/prefabs.ts';
import type { LibraryPrefab } from './voxel/prefabs.ts';
import { savedOpacity } from '../shared/look.ts';
import { restoredTasks } from './tasks.ts';
import { restoredBoard } from './taskboard.ts';
import { taskFilePath } from './boardfiles.ts';
import { isPicture } from './agentpicture.ts';
import { isMark } from './teammark.ts';
import { PAST_NAME, packPast, unpackPast } from './pastchats.ts';
import { packScene, unpackScene } from './scene/history.ts';
import type { PackedScene } from './scene/history.ts';
import { peek, savedCopy } from './savedcopy.ts';
import type {
  Agent,
  Automation,
  BackupListing,
  BackupRestoreResult,
  BackupResult,
  BackupSummary,
  Chat,
  Project,
  Routine,
  Team,
  VoxelWorld,
} from '../shared/types.ts';

export type { BackupListing } from '../shared/types.ts';

// (the shapes the page reads: shared/types.ts)
export type { BackupRestoreResult, BackupResult, BackupSummary };

export const BACKUP_EXT = '.dashbackup';
const MAGIC = 'MY-DASHBOARD-BACKUP';
const FORMAT = 1;
const HEAD_MAX = 64 * 1024; // the two header lines fit in this
const UNPACKED_MAX = 512 * 1024 * 1024; // the most a backup may unpack to (about the largest string JSON can read)
/** The biggest backup file accepted (it is gzipped, so never bigger than what it unpacks to). */
export const BACKUP_MAX = UNPACKED_MAX;

// How much of each kind is packed at most (the same limits as the auto-save into the project folder).
// A file that doesn't fit any more is left out and counted (BackupSummary.omitted). Keep docs/guide.md in step.
const CAP = {
  knowledge: 50 * 1024 * 1024,
  chats: 200 * 1024 * 1024,
  pastChats: 200 * 1024 * 1024,
  brain: 20 * 1024 * 1024,
  memory: 20 * 1024 * 1024,
  vectorMemory: 50 * 1024 * 1024,
  skills: 50 * 1024 * 1024,
  versions: 50 * 1024 * 1024,
  world: 300 * 1024 * 1024,
  library: 100 * 1024 * 1024,
  marks: 100 * 1024 * 1024,
  scene: 100 * 1024 * 1024,
};
// A kept version in a backup: <kind>/<item id>/<version id>.json, and a skill version's files under
// skills/<slug>/files-<version id>/. Agents and teams are the project's; skills are the library's
// (deleted ones too, so Recently deleted comes back).
const VERSION_FILE = /^(agents|teams|memory|skills)\/[^/]+\/[\w-]+\.json$/;
// A file of the voxel world in a backup: its meta, WORLD.md, an object's voxels or a WORLD.md version
const WORLD_FILE = /^(world\.json|WORLD\.md|(objects|prefabs)\/[\w-]+\.json|versions\/world-md\/[\w-]+\.json)$/;
// the folders those are in
const WORLD_DIR = /^(objects|prefabs|versions|versions\/world-md)$/;
// A MEMORY.md in a backup: <agent id or "brain">/MEMORY.md
const MEMORY_PATH = /^([^/]+)\/MEMORY\.md$/;
// Vector memory's records in a backup: brain.json, agents/<agent id>.json, teams/<team id>.json (never its index)
const VECTOR_MEMORY_PATH = /^(brain|(agents|teams)\/([\w.-]{1,80}))\.json$/;
const vectorMemoryOwner = (p: string): string | null => {
  const m = VECTOR_MEMORY_PATH.exec(p);
  if (!m || m[3]?.startsWith('.')) return null;
  // (agents/brain.json isn't the Brain's)
  return m[1] === 'brain' ? 'brain' : m[2] === 'teams' ? `team:${m[3]}` : m[3] ? agentOwnerOf(m[3]) : null;
};
// Files from the project folder that go in: the brief and the notes, not the whole folder (it can be a big repo)
const BRAIN_FILES = ['PROJECT.md', 'BRAIN.md'];
const BRAIN_DIRS = ['notes'];
const LOGO_RE = /^logo\.(png|jpg|webp|gif)$/;
const BACKGROUND_RE = /^background\.(png|jpg|webp|gif|webm|mp4)$/;
const BRAIN_MODEL_RE = /^brain-model\.(glb|gltf|obj|stl|ply|fbx)$/;
const ID_RE = /^[\w.-]+$/;
const CHAT_ID_RE = /^[\w-]+$/;
const PRESET_RE = /^p[at][\w-]+$/;
// A team's picture or 3D model: team-marks/<team id>.<ext> (see teammark.ts)
const MARK_RE = /^([\w.-]+)\.(png|jpg|jpeg|webp|gif|glb|gltf|obj|stl|ply|fbx)$/;
// An agent's picture: agent-pictures/<agent id>.<ext> (see agentpicture.ts)
const PICTURE_RE = /^([\w.-]+)\.(png|jpg|webp|gif)$/;

/** Where backups are written: a folder in your home folder. */
export const backupsRoot = (): string => {
  const dir = path.join(HOME, 'Athena Agents Backups');
  if (!movedOld) {
    movedOld = true;
    // Backups made under the app's old names (Blacksite, then My Dashboard before it): bring the
    // newest folder along, once
    const old = ['Blacksite Backups', 'My Dashboard Backups'].map((n) => path.join(HOME, n)).find((d) => exists(d));
    try {
      if (old && !exists(dir)) fs.renameSync(old, dir);
    } catch {
      /* in use or not allowed: new backups still go to the new folder */
    }
  }
  return dir;
};
let movedOld = false;

/** A file inside the backup, its bytes as base64. path uses "/" on every OS. */
export interface PackedFile {
  path: string;
  data: string;
}

/** The whole backup (the gzipped part). */
export interface BackupData {
  app: string;
  kind: 'workspace-backup';
  format: number;
  createdAt: number;
  project: {
    name: string;
    description: string;
    repo: string;
    skills: string[];
    brainPath: string;
    backgroundOpacity?: number;
    mapDotsOpacity?: number;
    vectorMemory?: boolean;
  };
  agents: Agent[];
  teams: Team[];
  routines: Routine[];
  /** Older backups: missing. */
  automations?: Automation[];
  layout: unknown;
  brainChat: unknown;
  tasks?: unknown;
  /** the Tasks board */
  board?: unknown;
  teamChats: { name: string; data: unknown }[];
  /** The Brain's and the teams' past conversations (pastchats.ts). Older backups: none. */
  pastChats?: { name: string; data: unknown }[];
  chats: { agentId: string; chat: Chat }[];
  knowledge: PackedFile[];
  /** MEMORY.md files (see MEMORY_PATH). Older backups: empty. */
  memory: PackedFile[];
  /** Vector memory's records (see VECTOR_MEMORY_PATH). Older backups: missing. */
  vectorMemory?: PackedFile[];
  brain: PackedFile[];
  logo: PackedFile | null;
  /** The picture behind the Station's map. Older backups: missing. */
  background?: PackedFile | null;
  /** The 3D model in the Brain's globe (brain-model.<ext>). Older backups: missing. */
  brainModel?: PackedFile | null;
  skills: { slug: string; files: PackedFile[] }[];
  /** Kept versions (see VERSION_FILE). Older backups: empty. */
  versions: PackedFile[];
  presets: Preset[];
  /** The voxel world the project uses (WORLD_FILE paths). Older backups: null. */
  world: { name: string; files: PackedFile[] } | null;
  /** The teams' pictures and 3D models (MARK_RE names). Older backups: missing. */
  teamMarks?: PackedFile[];
  /** The agents' pictures (PICTURE_RE names). Older backups: missing. */
  agentPictures?: PackedFile[];
  /** The Station's scene (.dashboard/scene/) and kept versions of it (server/scene/history.ts). Older backups: missing. */
  scene?: PackedScene | null;
  /** The prefab library (every project's), like the presets. Older backups: empty. */
  prefabLibrary: LibraryPrefab[];
  /** Files on the Tasks board's tasks and comments: paths in the uploads folder, as the board lists them. Older backups: missing. */
  taskFiles?: PackedFile[];
  /** Files left out because their kind's size limit was reached (see CAP) */
  omitted: number;
  /** Files that couldn't be read, so what is in them isn't here (see Unread). Older backups: missing. */
  unreadable?: string[];
}

// ---------- packing ----------
const projectDir = (id: string, ...p: string[]) => dataPath('projects', id, ...p);
// Plain .json files only: a link could point at data/secrets.json or anything else on the PC
// (and only in a folder that isn't a link itself: that would list a folder elsewhere)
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
/** Collects the files that are there but can't be read (damaged, or held by another program) while a backup is packed:
 *  the rest goes in, and the backup says which these were. Named from the data folder (projects/<id>/…, skills/…) or
 *  the project's own folder (notes/…): a backup may be handed on. */
class Unread {
  readonly files = new Set<string>();
  readonly brain: string;
  constructor(brain: string) {
    this.brain = brain;
  }
  /** e: why, when something was thrown. A file that is simply gone isn't one. */
  add(file: string, e?: unknown): void {
    if ((e as NodeJS.ErrnoException | undefined)?.code === 'ENOENT') return;
    const root = isInside(DATA, file) ? DATA : this.brain;
    this.files.add(path.relative(root, file).split(path.sep).join('/'));
  }
  /** A JSON file's value; null when it has none that can be read. */
  json<T>(file: string): T | null {
    try {
      const value = readJSONStrict<T | null>(file, null);
      if (value === null && exists(file)) this.add(file);
      return value;
    } catch {
      this.add(file);
      return null;
    }
  }
  /** As json, for a file that needn't be there (and only when it is a plain one, not a link). */
  plain(file: string, fallback: unknown): unknown {
    try {
      if (!fs.lstatSync(file).isFile()) return fallback;
    } catch (e) {
      this.add(file, e);
      return fallback;
    }
    return this.json<unknown>(file) ?? fallback;
  }
  all<T>(dir: string): T[] {
    return jsonFiles(dir)
      .map((n) => this.json<T>(path.join(dir, n)))
      .filter((x): x is T => Boolean(x));
  }
}

/** What is left of a kind's size limit, how many files didn't fit, and which couldn't be read. */
export interface Budget {
  left: number;
  omitted: number;
  unread: Pick<Unread, 'add'>;
}

/** Every plain file under dir (links are skipped), until budget bytes are used. `keep`: which files and folders (paths
 *  from `dir`) go in; the rest isn't read or counted. `json`: these are the dashboard's own JSON, and no use damaged. */
function packTree(
  dir: string,
  budget: Budget,
  prefix = '',
  keep?: (rel: string, isDir: boolean) => boolean,
  json?: (rel: string) => boolean,
): PackedFile[] {
  const out: PackedFile[] = [];
  // a linked folder is left out like a linked file (below the top, readdir's entries already say so)
  if (!isPlainDir(dir)) return out;
  const walk = (d: string, rel: string) => {
    let list: fs.Dirent[] = [];
    try {
      list = fs.readdirSync(d, { withFileTypes: true });
    } catch (e) {
      budget.unread.add(d, e);
      return;
    }
    for (const e of list) {
      const r = rel ? `${rel}/${e.name}` : e.name;
      const full = path.join(d, e.name);
      if (keep && !keep(r, e.isDirectory())) continue;
      if (e.isDirectory()) walk(full, r);
      else if (e.isFile()) {
        try {
          const { size } = fs.statSync(full);
          if (size > budget.left) {
            budget.omitted++;
            continue;
          }
          const bytes = fs.readFileSync(full);
          if (json?.(r) && !isJSON(bytes)) {
            budget.unread.add(full);
            continue;
          }
          budget.left -= size;
          out.push({ path: prefix + r, data: bytes.toString('base64') });
        } catch (e) {
          budget.unread.add(full, e);
        }
      }
    }
  };
  walk(dir, '');
  return out;
}

const isJSON = (bytes: Buffer): boolean => {
  try {
    return JSON.parse(stripBom(bytes.toString('utf8'))) !== null;
  } catch {
    return false;
  }
};

function packChats(id: string, budget: Budget): BackupData['chats'] {
  const out: BackupData['chats'] = [];
  const root = projectDir(id, 'chats');
  if (!isPlainDir(root)) return out;
  let agentDirs: fs.Dirent[] = [];
  try {
    agentDirs = fs.readdirSync(root, { withFileTypes: true }).filter((e) => e.isDirectory() && CHAT_ID_RE.test(e.name));
  } catch (e) {
    budget.unread.add(root, e);
    return out;
  }
  for (const a of agentDirs) {
    for (const n of jsonFiles(path.join(root, a.name))) {
      const file = path.join(root, a.name, n);
      let size = 0;
      try {
        const st = fs.lstatSync(file);
        if (!st.isFile()) continue;
        size = st.size;
      } catch (e) {
        budget.unread.add(file, e);
        continue;
      }
      if (size > budget.left) {
        budget.omitted++;
        continue;
      }
      const chat = readJSON<Chat>(file);
      if (!chat || !Array.isArray(chat.items)) {
        budget.unread.add(file);
        continue;
      }
      budget.left -= size;
      out.push({ agentId: a.name, chat });
    }
  }
  return out;
}

const UNREAD_SHOWN = 40;
function summarize(b: BackupData): BackupSummary {
  return {
    app: 'my-dashboard',
    format: FORMAT,
    createdAt: b.createdAt,
    name: b.project.name,
    description: b.project.description.slice(0, 1000),
    agents: b.agents.length,
    teams: b.teams.length,
    routines: b.routines.length,
    automations: b.automations?.length || 0,
    chats: b.chats.length,
    skills: b.skills.length,
    presets: b.presets.length,
    libraryPrefabs: b.prefabLibrary.length,
    knowledgeFiles: b.knowledge.length,
    memories: b.memory.length,
    versions: b.versions.filter((f) => VERSION_FILE.test(f.path)).length,
    omitted: b.omitted,
    // (this line is read on its own, and has to stay short: the whole list is inside)
    ...(b.unreadable?.length
      ? {
          unreadable: {
            count: b.unreadable.length,
            files: b.unreadable.slice(0, UNREAD_SHOWN).map((f) => f.slice(0, 200)),
          },
        }
      : {}),
    agentList: b.agents
      .slice(0, 12)
      .map((a) => ({ name: String(a.name || '').slice(0, 80), emoji: String(a.emoji || '🤖').slice(0, 8) })),
  };
}

/** Everything in the project, the skill library and the saved presets, as one object. */
export function packProject(p: Project): BackupData {
  const id = p.id;
  const unread = new Unread(p.brainPath);
  const budget = (left: number): Budget => ({ left, omitted: 0, unread });
  const brainBudget = budget(CAP.brain);
  const brain: PackedFile[] = [];
  for (const f of BRAIN_FILES) {
    const full = path.join(p.brainPath, f);
    try {
      const st = fs.lstatSync(full);
      if (st.isFile() && st.size > brainBudget.left) brainBudget.omitted++;
      else if (st.isFile()) {
        brainBudget.left -= st.size;
        brain.push({ path: f, data: fs.readFileSync(full).toString('base64') });
      }
    } catch (e) {
      unread.add(full, e);
    }
  }
  for (const d of BRAIN_DIRS) {
    const full = path.join(p.brainPath, d);
    try {
      if (fs.lstatSync(full).isDirectory()) brain.push(...packTree(full, brainBudget, `${d}/`));
    } catch (e) {
      unread.add(full, e);
    }
  }
  // the logo and the background (.dashboard/<name>.<ext>, plain files only)
  const packImage = (name: string, types: readonly string[] = ['png', 'jpg', 'webp', 'gif']): PackedFile | null => {
    for (const ext of types) {
      const f = path.join(p.brainPath, '.dashboard', `${name}.${ext}`);
      try {
        if (fs.lstatSync(f).isFile()) return { path: `${name}.${ext}`, data: fs.readFileSync(f).toString('base64') };
      } catch (e) {
        unread.add(f, e);
      }
    }
    return null;
  };
  const logo = packImage('logo');
  const background = packImage('background', BACKGROUND_EXT);
  // (the Brain's own 3D model, kept beside the logo)
  let brainModel: PackedFile | null = null;
  for (const ext of MODEL_EXT) {
    const f = path.join(p.brainPath, '.dashboard', `brain-model.${ext}`);
    try {
      if (fs.lstatSync(f).isFile()) {
        brainModel = { path: `brain-model.${ext}`, data: fs.readFileSync(f).toString('base64') };
        break;
      }
    } catch (e) {
      unread.add(f, e);
    }
  }
  const skillBudget = budget(CAP.skills);
  const skills: BackupData['skills'] = [];
  for (const e of fs.readdirSync(skillsLibrary(), { withFileTypes: true })) {
    if (!e.isDirectory() || !isSkillSlug(e.name)) continue;
    const files = packTree(path.join(skillsLibrary(), e.name), skillBudget);
    if (files.some((f) => f.path === 'SKILL.md')) skills.push({ slug: e.name, files });
  }
  // the kept versions: the project's agents and teams, and every skill's
  const versionBudget = budget(CAP.versions);
  // (<item id>/<version id>.json; a skill version's own files are anything)
  const packVersions = (dir: string, prefix: string) =>
    packTree(dir, versionBudget, prefix, undefined, (r) => /^[^/]+\/[\w-]+\.json$/.test(r));
  const versions = [
    ...packVersions(projectDir(id, 'versions', 'agents'), 'agents/'),
    ...packVersions(projectDir(id, 'versions', 'workflows'), 'teams/'),
    ...packVersions(projectDir(id, 'versions', 'memory'), 'memory/'),
    ...packVersions(projectDir(id, 'versions', 'automations'), 'automations/'),
    ...packVersions(skillVersionsDir(), 'skills/'),
  ];
  const chatBudget = budget(CAP.chats);
  const knowledgeBudget = budget(CAP.knowledge);
  const chats = packChats(id, chatBudget);
  // the Brain's and the teams' past conversations, newest first
  const pastBudget = budget(CAP.pastChats);
  const pastChats = packPast(id, pastBudget);
  const knowledge = packTree(projectDir(id, 'knowledge'), knowledgeBudget);
  const memoryBudget = budget(CAP.memory);
  const memory = packTree(projectDir(id, 'memory'), memoryBudget).filter((f) => MEMORY_PATH.test(f.path));
  const vectorBudget = budget(CAP.vectorMemory);
  const vectorMemory = packTree(
    projectDir(id, 'vector-memory'),
    vectorBudget,
    '',
    (r, dir) => (dir ? r === 'agents' || r === 'teams' : !!vectorMemoryOwner(r)),
    () => true,
  );
  // the voxel world (not its undo history)
  const worldBudget = budget(CAP.world);
  const w = p.world ? getWorld(p.world.id) : null;
  // world.json and WORLD.md first, so big voxels can't crowd them out; the undo history isn't read at all
  const top = (r: string) => r === 'world.json' || r === 'WORLD.md';
  const isWorldJSON = (r: string) => r.endsWith('.json');
  if (p.world && !w) unread.plain(worldDir(p.world.id, 'world.json'), null);
  const world = w
    ? {
        name: w.name,
        files: [
          ...packTree(worldDir(w.id), worldBudget, '', (r, dir) => !dir && top(r), isWorldJSON),
          ...packTree(
            worldDir(w.id),
            worldBudget,
            '',
            (r, dir) => (dir ? WORLD_DIR.test(r) : WORLD_FILE.test(r) && !top(r)),
            isWorldJSON,
          ),
        ],
      }
    : null;
  // the prefab library: shared by every project, so every backup carries it (like the presets), up to its cap
  let libraryLeft = CAP.library;
  let libraryOmitted = 0;
  const prefabLibrary = libraryEntries((file) => unread.add(file)).filter((e) => {
    const size = JSON.stringify(e).length;
    if (size > libraryLeft) return (libraryOmitted++, false);
    libraryLeft -= size;
    return true;
  });
  const marksBudget = budget(CAP.marks);
  const teamMarks = packTree(projectDir(id, 'team-marks'), marksBudget, '', (r, dir) => !dir && MARK_RE.test(r));
  // (the agents' pictures share the teams' room)
  const agentPictures = packTree(
    projectDir(id, 'agent-pictures'),
    marksBudget,
    '',
    (r, dir) => !dir && PICTURE_RE.test(r),
  );
  // the Station's scene, with some of its versions
  const scenePack = packScene(p, CAP.scene, (file, e) => unread.add(file, e));
  const presets = jsonFiles(dataPath('presets'))
    .map((n) => unread.json<Preset>(dataPath('presets', n)))
    .filter((x): x is Preset => !!x && PRESET_RE.test(String(x.id)));
  const data: BackupData = {
    app: 'my-dashboard',
    kind: 'workspace-backup',
    format: FORMAT,
    createdAt: Date.now(),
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
    agents: unread.all<Agent>(projectDir(id, 'agents')),
    teams: unread.all<Team>(projectDir(id, 'workflows')),
    routines: unread.all<Routine>(projectDir(id, 'routines')),
    automations: unread.all<Automation>(projectDir(id, 'automations')),
    layout: unread.plain(projectDir(id, 'layout.json'), {}),
    brainChat: unread.plain(projectDir(id, 'brain-chat.json'), { messages: [] }),
    tasks: unread.plain(projectDir(id, 'tasks.json'), { tasks: [] }),
    board: unread.plain(projectDir(id, 'board.json'), { tasks: [] }),
    teamChats: jsonFiles(projectDir(id, 'teamchats'))
      .map((name) => ({ name, data: unread.json<unknown>(projectDir(id, 'teamchats', name)) }))
      .filter((x) => x.data != null),
    pastChats,
    chats,
    knowledge,
    memory,
    vectorMemory,
    brain,
    logo,
    background,
    brainModel,
    skills,
    versions,
    presets,
    world,
    prefabLibrary,
    teamMarks,
    agentPictures,
    scene: scenePack.scene,
    taskFiles: [],
    omitted:
      scenePack.omitted +
      brainBudget.omitted +
      skillBudget.omitted +
      chatBudget.omitted +
      pastBudget.omitted +
      knowledgeBudget.omitted +
      memoryBudget.omitted +
      vectorBudget.omitted +
      versionBudget.omitted +
      worldBudget.omitted +
      libraryOmitted +
      marksBudget.omitted,
  };
  // The files on board tasks and their comments (their copies in the uploads folder), the board's order first. No
  // limit of their own: as many as the backup can still hold (it unpacks to at most UNPACKED_MAX, files as base64).
  const room = budget(Math.max(0, Math.floor(((UNPACKED_MAX - JSON.stringify(data).length - 1024 * 1024) * 3) / 4)));
  const listed = restoredBoard(data.board).tasks.flatMap((t) => [
    ...(t.files || []),
    ...(t.comments || []).flatMap((c) => c.files || []),
  ]);
  // and the teams' reference files (kept by absolute path into the uploads folder: packed by their place in it; a
  // restore finds them there again, see uploads.ts relocated())
  const teamRels = withProject(p, () => {
    const root = safeUploadsRoot();
    if (!root) return [];
    const files = data.teams.flatMap((t) => cleanAttachments(t.files, 1000));
    return files.flatMap((f) => {
      const below = (abs: string): string[] =>
        fs.statSync(abs).isDirectory()
          ? fs.readdirSync(abs).flatMap((n) => below(path.join(abs, n)))
          : [path.relative(root, abs).split(path.sep).join('/')];
      try {
        return below(f.replace(/[\\/]$/, ''));
      } catch {
        return [];
      }
    });
  });
  for (const rel of new Set([...listed.map((f) => f.path), ...teamRels])) {
    const file = taskFilePath(p, rel);
    if (!file) continue;
    try {
      const { size } = fs.statSync(file);
      if (size > room.left) {
        room.omitted++;
        continue;
      }
      data.taskFiles!.push({ path: rel, data: fs.readFileSync(file).toString('base64') });
      room.left -= size;
    } catch (e) {
      unread.add(file, e);
    }
  }
  data.omitted += room.omitted;
  if (unread.files.size) data.unreadable = [...unread.files].sort();
  return data;
}

/** The bytes of a backup file. (max: what its reader takes; smaller only in tests) */
export function encodeBackup(b: BackupData, max = UNPACKED_MAX): Buffer {
  const head = `${MAGIC} ${FORMAT}\n${JSON.stringify(summarize(b))}\n`;
  const body = JSON.stringify(b);
  // (each kind fits its own limit, but all of them together may not: a backup that couldn't be read back isn't made)
  if (Buffer.byteLength(body) > max)
    throw new Error(
      `This project is too big to back up whole (${Math.round(Buffer.byteLength(body) / 1024 / 1024)} MB unpacked; a backup holds ${Math.round(max / 1024 / 1024)} MB). Make its world, team pictures or knowledge smaller first.`,
    );
  return Buffer.concat([Buffer.from(head, 'utf8'), zlib.gzipSync(body)]);
}

const stamp = (t: number) => {
  const d = new Date(t);
  const two = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}_${two(d.getHours())}-${two(d.getMinutes())}-${two(d.getSeconds())}`;
};

/** Back up a project into the backups folder. */
export function createBackup(id: string): BackupResult {
  const p = listProjects().find((x) => x.id === id);
  if (!p) throw new Error('No such project.');
  const b = packProject(p);
  const bytes = encodeBackup(b);
  const dir = ensureDir(backupsRoot());
  const base = `${slugify(p.name)}-${stamp(b.createdAt)}`;
  let name = `${base}${BACKUP_EXT}`;
  for (let i = 2; exists(path.join(dir, name)); i++) name = `${base}-${i}${BACKUP_EXT}`;
  const file = path.join(dir, name);
  // write next to it first, so a full disk never leaves half a backup with the real name
  const tmp = `${file}.tmp`;
  fs.writeFileSync(tmp, bytes);
  fs.renameSync(tmp, file);
  const summary = summarize(b);
  log(
    'project',
    `Backed up "${p.name}" (${summary.agents} agents, ${summary.teams} teams, ${summary.skills} skills) to ${file}${b.unreadable ? `. Not in it, because they can't be read: ${b.unreadable.join(', ')}` : ''}`,
  );
  return { file, name, size: bytes.length, summary, ...(b.unreadable ? { unreadable: b.unreadable } : {}) };
}

/**
 * Checks a backup that was just written before anything is deleted because of it: the file is there, is not empty, is the size that was
 * written, reads back completely, and is of this project. Throws (saying nothing was deleted) when any of that is not so.
 */
export function verifyBackup(made: BackupResult, p: Pick<Project, 'name'>): void {
  let size: number;
  try {
    size = fs.statSync(made.file).size;
  } catch {
    throw new Error('The backup was not written, so nothing was deleted.');
  }
  if (size < 100 || size !== made.size) throw new Error('The backup is empty or incomplete, so nothing was deleted.');
  let data: BackupData;
  try {
    data = decodeBackup(fs.readFileSync(made.file));
  } catch (e) {
    throw new Error(`The backup could not be read back (${(e as Error).message}), so nothing was deleted.`);
  }
  if (data.project?.name !== p.name) throw new Error('The backup is not of this project, so nothing was deleted.');
}

/** The project's data in the dashboard (agents, teams, chats, Outbox, artifacts…) is moved here, not erased: data/_removed-<day>/. */
function setAsideProjectData(id: string): string {
  const from = dataPath('projects', id);
  if (!isPlainDir(from)) return '';
  const day = new Date().toISOString().slice(0, 10);
  const dir = ensureDir(dataPath(`_removed-${day}`));
  let to = path.join(dir, `project-${id}`);
  for (let i = 2; exists(to); i++) to = path.join(dir, `project-${id}-${i}`);
  fs.renameSync(from, to);
  return to;
}

/**
 * Delete a project, safely: back it up, check the backup, and only then remove it from the dashboard. Its dashboard data is set
 * aside (not erased) and its Brain folder on the PC is never touched. Returns the backup and where the data went.
 */
export function backupAndDeleteProject(id: string): { backup: BackupResult; setAside: string } {
  const list = listProjects();
  const p = list.find((x) => x.id === id);
  if (!p) throw new Error('No such project.');
  if (list.length <= 1) throw new Error('Keep at least one project.');
  const made = createBackup(id);
  verifyBackup(made, p);
  // (only the project's own files: what it shares with others, and its folder, stay where they are)
  const lost = (made.unreadable || []).filter((f) => f.startsWith(`projects/${id}/`));
  if (lost.length)
    throw Object.assign(
      new Error(
        `Nothing was deleted: the backup is not complete, because ${lost.length === 1 ? "a file of the project can't" : `${lost.length} files of the project can't`} be read (${lost.slice(0, 5).join(', ')}${lost.length > 5 ? ', …' : ''}, in ${DATA}). Fix or remove ${lost.length === 1 ? 'it' : 'them'}, then delete the project again.`,
      ),
      { status: 409 },
    );
  removeProject(id);
  // (its search index is a file in that folder: Windows won't move a folder with an open file in it)
  closeIndex(id);
  const setAside = setAsideProjectData(id);
  log(
    'project',
    `Deleted the project "${p.name}" (backup ${made.file}${setAside ? `, its data set aside in ${setAside}` : ''})`,
  );
  return { backup: made, setAside };
}

// Restoring a backup and copying a project run one at a time: each holds a whole unpacked project in memory.
let unpacking = false;
/** Runs a restore or a copy unless one is going (then 409 with `busy`). What fails is answered 400 with its message. */
export async function oneAtATime<T>(busy: string, fn: () => Promise<T>): Promise<T> {
  if (unpacking) throw Object.assign(new Error(busy), { status: 409 });
  unpacking = true;
  try {
    return await fn();
  } catch (e) {
    throw Object.assign(new Error(e instanceof Error ? e.message : String(e)), { status: 400 });
  } finally {
    unpacking = false;
  }
}

/** A copy of a project (its agents, teams, routines, notes, skills and chats; schedules start paused) as a new project. */
export async function cloneProject(
  id: string,
  name?: string,
): Promise<{ project: Project; restored: BackupRestoreResult }> {
  const p = listProjects().find((x) => x.id === id);
  if (!p) throw new Error('No such project.');
  const bytes = encodeBackup(packProject(p));
  return restoreBackup(bytes, { name: String(name || '').trim() || `${p.name} (copy)` });
}

// ---------- reading ----------
function splitHead(buf: Buffer): { summary: BackupSummary | null; body: number } | null {
  const end1 = buf.indexOf(0x0a);
  if (end1 < 0 || end1 > 100) return null;
  const m = new RegExp(`^${MAGIC} (\\d+)$`).exec(buf.toString('utf8', 0, end1).trim());
  if (!m) return null;
  if (Number(m[1]) > FORMAT)
    throw new Error('This backup was made by a newer version of the dashboard. Update it first.');
  const end2 = buf.indexOf(0x0a, end1 + 1);
  if (end2 < 0) return null;
  let summary: BackupSummary | null = null;
  try {
    summary = JSON.parse(buf.toString('utf8', end1 + 1, end2)) as BackupSummary;
  } catch {
    /* the summary is only for show */
  }
  return { summary, body: end2 + 1 };
}

/** What a backup holds, from its first lines only. */
export function readSummary(buf: Buffer): BackupSummary | null {
  try {
    return splitHead(buf)?.summary ?? null;
  } catch {
    return null;
  }
}

/** Unpack and check a backup. Throws with a plain message when it isn't one. */
export function decodeBackup(buf: Buffer): BackupData {
  const head = splitHead(buf);
  if (!head) throw new Error("That file isn't a dashboard backup.");
  let json: string;
  try {
    json = zlib.gunzipSync(buf.subarray(head.body), { maxOutputLength: UNPACKED_MAX }).toString('utf8');
  } catch (e) {
    throw new Error(
      /maxOutputLength|buffer|size/i.test(String((e as Error).message))
        ? 'That backup is too big to open.'
        : 'That backup is damaged (it could not be unpacked).',
    );
  }
  let b: Partial<BackupData>;
  try {
    b = JSON.parse(json) as Partial<BackupData>;
  } catch {
    throw new Error('That backup is damaged (it is not valid JSON inside).');
  }
  if (!b || b.app !== 'my-dashboard' || b.kind !== 'workspace-backup' || typeof b.project !== 'object' || !b.project)
    throw new Error("That file isn't a dashboard backup.");
  const arr = <T>(v: unknown): T[] => (Array.isArray(v) ? (v as T[]) : []);
  const files = (v: unknown): PackedFile[] =>
    arr<PackedFile>(v).filter((f) => f && typeof f.path === 'string' && typeof f.data === 'string');
  const pr = b.project as Partial<BackupData['project']>;
  return {
    app: 'my-dashboard',
    kind: 'workspace-backup',
    format: Number(b.format) || FORMAT,
    createdAt: Number(b.createdAt) || 0,
    project: {
      name: String(pr.name || ''),
      description: String(pr.description || ''),
      repo: String(pr.repo || ''),
      skills: arr<unknown>(pr.skills).map(String),
      brainPath: String(pr.brainPath || ''),
      ...savedOpacity(pr),
      ...(pr.vectorMemory === true ? { vectorMemory: true } : {}),
    },
    agents: arr<Agent>(b.agents).filter(
      (a) => a && typeof a === 'object' && typeof a.id === 'string' && ID_RE.test(a.id),
    ),
    teams: arr<Team>(b.teams).filter((t) => t && typeof t === 'object' && typeof t.id === 'string' && ID_RE.test(t.id)),
    routines: arr<Routine>(b.routines).filter(
      (r) => r && typeof r === 'object' && typeof r.id === 'string' && ID_RE.test(r.id),
    ),
    automations: cleanAutomations(b.automations),
    layout: b.layout && typeof b.layout === 'object' ? b.layout : {},
    brainChat: b.brainChat && typeof b.brainChat === 'object' ? b.brainChat : { messages: [] },
    tasks: restoredTasks(b.tasks),
    board: restoredBoard(b.board),
    teamChats: arr<BackupData['teamChats'][number]>(b.teamChats).filter(
      (c) => c && typeof c.name === 'string' && /^[\w.-]+\.json$/.test(c.name) && c.data != null,
    ),
    pastChats: arr<{ name: string; data: unknown }>(b.pastChats).filter(
      (c) => c && typeof c.name === 'string' && PAST_NAME.test(c.name) && c.data != null,
    ),
    chats: arr<BackupData['chats'][number]>(b.chats).filter(
      (c) =>
        c &&
        typeof c.agentId === 'string' &&
        CHAT_ID_RE.test(c.agentId) &&
        c.chat &&
        typeof c.chat.id === 'string' &&
        CHAT_ID_RE.test(c.chat.id) &&
        Array.isArray(c.chat.items),
    ),
    knowledge: files(b.knowledge),
    memory: files(b.memory).filter((f) => isMemoryOwner(MEMORY_PATH.exec(f.path)?.[1])),
    vectorMemory: files(b.vectorMemory).filter((f) => !!vectorMemoryOwner(f.path)),
    brain: files(b.brain),
    logo:
      b.logo && typeof b.logo.path === 'string' && LOGO_RE.test(b.logo.path) && typeof b.logo.data === 'string'
        ? b.logo
        : null,
    background:
      b.background &&
      typeof b.background.path === 'string' &&
      BACKGROUND_RE.test(b.background.path) &&
      typeof b.background.data === 'string'
        ? b.background
        : null,
    brainModel:
      b.brainModel &&
      typeof b.brainModel.path === 'string' &&
      BRAIN_MODEL_RE.test(b.brainModel.path) &&
      typeof b.brainModel.data === 'string'
        ? b.brainModel
        : null,
    skills: arr<BackupData['skills'][number]>(b.skills)
      .filter((s) => s && isSkillSlug(s.slug))
      .map((s) => ({ slug: s.slug, files: files(s.files) }))
      .filter((s) => s.files.some((f) => f.path === 'SKILL.md')),
    versions: files(b.versions),
    presets: arr<Preset>(b.presets).filter(
      (p) => p && typeof p === 'object' && PRESET_RE.test(String(p.id)) && (p.kind === 'agent' || p.kind === 'team'),
    ),
    prefabLibrary: arr<LibraryPrefab>(b.prefabLibrary).filter((e) => e && typeof e === 'object'),
    world:
      b.world && typeof b.world === 'object' && Array.isArray(b.world.files)
        ? {
            name: String(b.world.name || 'World').slice(0, 80),
            files: files(b.world.files).filter((f) => WORLD_FILE.test(f.path)),
          }
        : null,
    teamMarks: files(b.teamMarks).filter((f) => MARK_RE.test(f.path)),
    agentPictures: files(b.agentPictures).filter((f) => PICTURE_RE.test(f.path)),
    scene:
      b.scene && typeof b.scene === 'object'
        ? { files: files((b.scene as PackedScene).files), history: files((b.scene as PackedScene).history) }
        : null,
    taskFiles: files(b.taskFiles),
    omitted: Number(b.omitted) || 0,
    ...(Array.isArray(b.unreadable) && b.unreadable.length
      ? { unreadable: b.unreadable.filter((f) => typeof f === 'string') }
      : {}),
  };
}

/** The backups in the backups folder, newest first. */
export function listBackups(): BackupListing[] {
  const dir = backupsRoot();
  let names: string[] = [];
  try {
    names = fs.readdirSync(dir).filter((n) => n.endsWith(BACKUP_EXT));
  } catch {
    return [];
  }
  const out: BackupListing[] = [];
  for (const name of names) {
    const file = path.join(dir, name);
    try {
      const st = fs.statSync(file);
      if (!st.isFile()) continue;
      const fd = fs.openSync(file, 'r');
      const head = Buffer.alloc(Math.min(HEAD_MAX, st.size));
      try {
        fs.readSync(fd, head, 0, head.length, 0);
      } finally {
        fs.closeSync(fd);
      }
      out.push({ name, size: st.size, modifiedAt: st.mtimeMs, summary: readSummary(head) });
    } catch {
      /* unreadable: leave it out */
    }
  }
  return out.sort((a, b) => b.modifiedAt - a.modifiedAt).slice(0, 50);
}

/** A backup in the backups folder, by file name only. */
export function readBackupFile(name: string): Buffer {
  const base = path.basename(String(name || ''));
  if (base !== name || !base.endsWith(BACKUP_EXT)) throw new Error('No such backup.');
  const file = insideRoots(path.join(backupsRoot(), base), [backupsRoot()]);
  if (!file || !exists(file)) throw new Error('No such backup.');
  if (fs.statSync(file).size > BACKUP_MAX) throw new Error('That backup is too big to open.');
  return fs.readFileSync(file);
}

// ---------- restoring ----------
/** root joined with a "/" path from a backup, or null when it would leave root (.., absolute, a link). */
function safeJoin(root: string, rel: string): string | null {
  if (
    !rel ||
    rel.length > 500 ||
    rel.includes('\0') ||
    /^[a-zA-Z]:/.test(rel) ||
    rel.startsWith('/') ||
    rel.startsWith('\\')
  )
    return null;
  const parts = rel.split(/[\\/]/);
  if (parts.some((x) => !x || x === '.' || x === '..')) return null;
  const out = path.join(root, ...parts);
  return insideRoots(out, [root]) ? out : null;
}

function writePacked(root: string, f: PackedFile, { overwrite = true } = {}): boolean {
  const dest = safeJoin(root, f.path);
  if (!dest) return false;
  if (!overwrite && (exists(dest) || isLink(dest))) return false;
  try {
    ensureDir(path.dirname(dest));
    // check again now the folders exist: one of them could be a link that was already there
    if (!insideRoots(dest, [root])) return false;
    fs.writeFileSync(dest, Buffer.from(f.data, 'base64'));
    return true;
  } catch {
    return false;
  }
}

const isLink = (f: string): boolean => {
  try {
    return fs.lstatSync(f).isSymbolicLink();
  } catch {
    return false;
  }
};

/** The same path under a new folder, if p was inside the old one (works across Windows and Unix paths). */
export function rebase(p: string, from: string, to: string): string | null {
  if (!p || !from) return null;
  const norm = (s: string) => s.replace(/\\/g, '/').replace(/\/+$/, '');
  const a = norm(p);
  const b = norm(from);
  const fold = /^[a-z]:\//i.test(b) ? (s: string) => s.toLowerCase() : (s: string) => s;
  if (fold(a) === fold(b)) return to;
  if (a.length > b.length && fold(a.slice(0, b.length)) === fold(b) && a[b.length] === '/')
    return path.join(to, ...a.slice(b.length + 1).split('/'));
  return null;
}

/** The plain files under dir, as "/" paths (links are left out, as packTree does). */
function treeFiles(dir: string): string[] {
  const out: string[] = [];
  const walk = (d: string, rel: string) => {
    let list: fs.Dirent[] = [];
    try {
      list = fs.readdirSync(d, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of list) {
      const r = rel ? `${rel}/${e.name}` : e.name;
      if (e.isDirectory()) walk(path.join(d, e.name), r);
      else if (e.isFile()) out.push(r);
    }
  };
  walk(dir, '');
  return out;
}

// The same skill: exactly the same files (none more, none less) with the same bytes
export function sameFiles(dir: string, files: PackedFile[]): boolean {
  const here = treeFiles(dir).sort();
  const there = files.map((f) => f.path).sort();
  if (here.length !== there.length || here.some((p, i) => p !== there[i])) return false;
  return files.every((f) => {
    const p = safeJoin(dir, f.path);
    try {
      return !!p && fs.readFileSync(p).equals(Buffer.from(f.data, 'base64'));
    } catch {
      return false;
    }
  });
}

function restoreSkills(list: BackupData['skills']): {
  added: number;
  same: number;
  renamed: { from: string; to: string }[];
  map: Map<string, string>;
} {
  const lib = skillsLibrary();
  const map = new Map<string, string>();
  const renamed: { from: string; to: string }[] = [];
  let added = 0;
  let same = 0;
  for (const s of list) {
    const dir = path.join(lib, s.slug);
    if (exists(dir)) {
      if (sameFiles(dir, s.files)) {
        same++;
        continue;
      }
      // a different skill with the same id: keep yours, add this one next to it
      let slug = `${s.slug.slice(0, 54)}-restored`;
      for (let i = 2; exists(path.join(lib, slug)); i++) slug = `${s.slug.slice(0, 54)}-restored-${i}`;
      map.set(s.slug, slug);
      renamed.push({ from: s.slug, to: slug });
    }
    const target = ensureDir(path.join(lib, map.get(s.slug) || s.slug));
    for (const f of s.files) writePacked(target, f);
    forgetSkill(path.basename(target));
    if (!map.has(s.slug)) added++;
  }
  return { added, same, renamed, map };
}

export interface RestoreOptions {
  name?: string;
  folder?: string;
  description?: string;
}

/** Make a new project from a backup. Its folder is new, or one you have (nothing in it is overwritten). */
export async function restoreBackup(
  buf: Buffer,
  opts: RestoreOptions = {},
): Promise<{ project: Project; restored: BackupRestoreResult }> {
  // read and check all of it before anything is created
  const b = decodeBackup(buf);
  const name = String(opts.name || '').trim() || b.project.name || 'Restored project';
  const owner = (dir: string) => listProjects().find((p) => sameFolder(p.brainPath, dir));
  let folder = String(opts.folder || '')
    .trim()
    .replace(/^"|"$/g, '');
  if (folder) {
    const taken = owner(folder);
    if (taken)
      throw new Error(`That folder belongs to the project "${taken.name}". Pick another folder for the restored copy.`);
    // (from a project taken off the list: the restored one would be saved over its chats and files)
    if (savedCopy(folder).state !== 'none')
      throw new Error(
        `A project is already saved in that folder${peek(folder)?.name ? ` ("${peek(folder)!.name}")` : ''}. Pick another folder for the restored copy, or open that folder as a project instead.`,
      );
  } else {
    // a new folder in the projects folder that no project uses yet (the original may still be on this PC)
    const base = path.join(projectsRoot(), slugify(name));
    folder = base;
    for (let i = 2; owner(folder) || (exists(folder) && fs.readdirSync(folder).length); i++) folder = `${base}-${i}`;
  }
  // a BRAIN.md already there is yours: only the one the new project starts with is replaced by the saved one
  const hadBrainMd = exists(path.join(folder, 'BRAIN.md')) || isLink(path.join(folder, 'BRAIN.md'));
  const created = await createProject({
    name,
    mode: 'new',
    folder,
    description: String(opts.description || '').trim() || b.project.description,
  });
  const id = created.id;
  const oldBrain = b.project.brainPath;
  const newBrain = created.brainPath;

  // the brief and notes first, so the agents' knowledge folders in them are there when they are checked
  // (only into a file that isn't there yet: the folder may be one you have)
  const brainFiles = b.brain.filter((f) => {
    if (!BRAIN_FILES.includes(f.path) && !BRAIN_DIRS.some((d) => f.path.startsWith(`${d}/`))) return false;
    return writePacked(newBrain, f, { overwrite: f.path === 'BRAIN.md' && !hadBrainMd });
  }).length;

  const skills = restoreSkills(b.skills);
  const swap = (list: unknown): string[] =>
    Array.isArray(list) ? list.map((s) => skills.map.get(String(s)) || String(s)) : [];
  const known = (list: string[]) => list.filter((s) => isSkillSlug(s) && exists(path.join(skillsLibrary(), s)));

  let paused = 0;
  // count: false for a team's old versions (they don't run; restoring one later starts it paused too)
  const pause = <T extends { enabled?: boolean; schedule?: { type?: string } }>(x: T, count = true): T => {
    if (x.enabled && x.schedule && x.schedule.type && x.schedule.type !== 'none') {
      if (count) paused++;
      return { ...x, enabled: false };
    }
    return x;
  };

  // an agent (or one of its versions) as it fits here: skills renamed, folders moved with the project
  const fixAgent = (a: Agent): Agent => {
    const agent: Agent = { ...a, skills: swap(a.skills) };
    // folders inside the old project folder move with it; folders that aren't on this PC are dropped
    if (typeof agent.workspace === 'string' && agent.workspace) {
      const moved = rebase(agent.workspace, oldBrain, newBrain);
      agent.workspace = moved ?? (path.isAbsolute(agent.workspace) && exists(agent.workspace) ? agent.workspace : '');
    }
    if (agent.knowledge && Array.isArray(agent.knowledge.folders)) {
      agent.knowledge = {
        ...agent.knowledge,
        folders: agent.knowledge.folders
          .map((f) => rebase(String(f), oldBrain, newBrain) ?? String(f))
          .filter((f) => path.isAbsolute(f) && exists(f)),
      };
    }
    return agent;
  };
  for (const a of b.agents) writeJSON(projectDir(id, 'agents', `${a.id}.json`), fixAgent(a));
  for (const t of b.teams)
    writeJSON(projectDir(id, 'workflows', `${t.id}.json`), pause({ ...t, skills: swap(t.skills) }));
  const versions = restoreVersions(b, id, skills.map, {
    agent: (a) => fixAgent(a),
    team: (t) => pause({ ...t, skills: swap(t.skills) }, false),
  });
  for (const r of b.routines) {
    const mentions = (Array.isArray(r.mentions) ? r.mentions : []).map((m) =>
      m && m.kind === 'skill' ? { ...m, id: skills.map.get(m.id) || m.id } : m,
    );
    writeJSON(projectDir(id, 'routines', `${r.id}.json`), pause({ ...r, mentions }));
  }
  for (const a of b.automations || []) writeJSON(projectDir(id, 'automations', `${a.id}.json`), a);
  writeJSON(projectDir(id, 'layout.json'), b.layout);
  writeJSON(projectDir(id, 'brain-chat.json'), b.brainChat);
  writeJSON(projectDir(id, 'tasks.json'), restoredTasks(b.tasks));
  writeJSON(projectDir(id, 'board.json'), restoredBoard(b.board));
  // the board's and the teams' files back into the uploads folder, where they were (never over a file already there)
  for (const f of b.taskFiles || []) writePacked(path.join(newBrain, 'uploads'), f, { overwrite: false });
  for (const c of b.teamChats) writeJSON(projectDir(id, 'teamchats', c.name), c.data);
  unpackPast(id, b.pastChats || []);
  // chats go back under the agent and id they were saved as (whatever the chat itself claims)
  const agentIds = new Set(b.agents.map((a) => a.id));
  let chats = 0;
  for (const { agentId, chat } of b.chats) {
    if (!agentIds.has(agentId)) continue;
    const { _deleted, ...rest } = chat;
    // an engine's session (Claude Code, Codex, Hermes, OpenClaw…) stays the original's: the copy starts a
    // new one from the chat so far, so the two don't carry on in one conversation
    const session = rest.sessionId ? { sessionId: null, reseed: true } : {};
    writeJSON(projectDir(id, 'chats', agentId, `${chat.id}.json`), { ...rest, ...session, agentId });
    chats++;
  }
  // the teams' pictures and models, beside their teams
  const teamIds = new Set(b.teams.map((t) => t.id));
  for (const f of b.teamMarks || []) {
    // (only real pictures and models of the type their name says, as one from the page)
    const [, teamId, ext] = MARK_RE.exec(f.path)!;
    if (teamIds.has(teamId) && isMark(ext, Buffer.from(f.data, 'base64')))
      writePacked(ensureDir(projectDir(id, 'team-marks')), f);
  }
  // the agents' pictures, beside their agents (only real pictures of the type their name says, as one from the page)
  for (const f of b.agentPictures || []) {
    const [, agentId, ext] = PICTURE_RE.exec(f.path)!;
    if (agentIds.has(agentId) && isPicture(ext, Buffer.from(f.data, 'base64')))
      writePacked(ensureDir(projectDir(id, 'agent-pictures')), f);
  }
  const kRoot = ensureDir(projectDir(id, 'knowledge'));
  const knowledgeFiles = b.knowledge.filter((f) => writePacked(kRoot, f)).length;
  // MEMORY.md files go back under the agent (or the Brain) they were saved for
  const memories = b.memory.filter((f) =>
    putMemory(id, MEMORY_PATH.exec(f.path)![1], Buffer.from(f.data, 'base64').toString('utf8')),
  ).length;
  // vector memory's records, under the owner each file was saved for (the index is made again from them)
  for (const f of b.vectorMemory || []) {
    const owner = vectorMemoryOwner(f.path);
    if (!owner) continue;
    try {
      putRecords(id, owner, JSON.parse(Buffer.from(f.data, 'base64').toString('utf8')));
    } catch {
      /* not JSON: left out */
    }
  }
  // the voxel world: always a new world of this project's own (a clone mustn't build in the original's)
  if (b.world?.files.some((f) => f.path === 'world.json')) {
    const fresh = newWorld(id, b.world.name);
    for (const f of b.world.files) if (f.path !== 'world.json') writePacked(worldDir(fresh.id), f);
    let saved: Partial<VoxelWorld> = {};
    try {
      saved = JSON.parse(
        Buffer.from(b.world.files.find((f) => f.path === 'world.json')!.data, 'base64').toString('utf8'),
      ) as Partial<VoxelWorld>;
    } catch {
      /* the voxels came back; the world starts plain */
    }
    writeJSON(worldDir(fresh.id, 'world.json'), {
      ...fresh,
      ...saved,
      format: 1,
      id: fresh.id,
      homeProject: id,
      name: fresh.name,
    });
    setLink(id, { id: fresh.id, mode: 'own' });
  }

  let logo = false;
  if (b.logo) {
    try {
      const ext = b.logo.path.slice(5);
      setLogo(id, `data:image/${ext === 'jpg' ? 'jpeg' : ext};base64,${b.logo.data}`);
      logo = true;
    } catch {
      /* not a picture after all: no logo */
    }
  }
  let background = false;
  if (b.background) {
    try {
      // (what it is comes from its bytes, not this type)
      setBackground(id, `data:image/png;base64,${b.background.data}`);
      background = true;
    } catch {
      /* not a picture or video after all: no background */
    }
  }
  // the Station's scene and its versions
  let scene = false;
  if (b.scene)
    try {
      scene = unpackScene(created, b.scene);
    } catch (e) {
      console.error('restore: the scene did not come back:', e);
    }
  if (b.brainModel)
    try {
      setModel(id, b.brainModel.path, `data:application/octet-stream;base64,${b.brainModel.data}`);
    } catch {
      /* not a model after all: the globe keeps its own */
    }

  // saved presets: added when not there yet (their ids are unique, so the same id is the same preset)
  let presetsAdded = 0;
  let presetsSame = 0;
  for (const pr of b.presets) {
    const file = dataPath('presets', `${pr.id}.json`);
    if (exists(file)) {
      presetsSame++;
      continue;
    }
    const copy = structuredClone(pr);
    if (copy.kind === 'agent' && copy.agent) copy.agent.skills = swap(copy.agent.skills);
    if (copy.kind === 'team') {
      if (copy.team) copy.team.skills = swap(copy.team.skills);
      copy.members = (copy.members || []).map((m) => ({ ...m, skills: swap(m.skills) }));
    }
    writeJSON(file, copy);
    presetsAdded++;
  }

  // the prefab library: added when not there yet (by id), like the presets
  let libraryAdded = 0;
  let librarySame = 0;
  for (const e of b.prefabLibrary) {
    const r = putLibraryEntry(e);
    if (r === 'added') libraryAdded++;
    else if (r === 'same') librarySame++;
  }

  let project = created;
  const projSkills = known(swap(b.project.skills));
  if (projSkills.length) project = updateProject(id, { skills: projSkills });
  // how strong its Station background picture and map dots were, and whether vector memory was on
  project = updateProject(id, {
    ...savedOpacity(b.project),
    ...(b.project.vectorMemory ? { vectorMemory: true } : {}),
  });
  emit('project', { id });
  emit('skills');
  log(
    'project',
    `Restored "${project.name}" from a backup: ${b.agents.length} agents, ${b.teams.length} teams, ${b.routines.length} routines, ${b.automations?.length || 0} automations, ${chats} chats, ${skills.added} new skills`,
  );
  return {
    project,
    restored: {
      agents: b.agents.length,
      teams: b.teams.length,
      routines: b.routines.length,
      automations: b.automations?.length || 0,
      chats,
      knowledgeFiles,
      memories,
      brainFiles,
      skills: { added: skills.added, same: skills.same, renamed: skills.renamed },
      presets: { added: presetsAdded, same: presetsSame },
      libraryPrefabs: { added: libraryAdded, same: librarySame },
      versions,
      paused,
      logo,
      background,
      scene,
      ...(b.unreadable?.length ? { unreadable: b.unreadable } : {}),
    },
  };
}

// The kept versions in a backup. Agents' and teams' go into the new project (deleted ones too: they
// show in Recently deleted). A skill's follow the skill: under its new id when it was added as
// <id>-restored, merged with the history here when it's the same skill, and left out when a skill here
// with that id isn't the backup's (two histories never mix). Each version is checked field by field and
// put back under the item and id it was saved as; the newest 50 of each are kept.
function restoreVersions(
  b: BackupData,
  id: string,
  skillMap: Map<string, string>,
  fix: { agent: (a: Agent) => Agent; team: (t: Team) => Team },
): number {
  interface Group {
    kind: 'agents' | 'teams' | 'memory' | 'automations' | 'skills';
    itemId: string;
    versions: Map<string, unknown>;
    files: Map<string, PackedFile[]>;
  }
  const groups = new Map<string, Group>();
  for (const f of b.versions) {
    const parts = f.path.split('/');
    if (parts.length < 3) continue;
    const [kind, itemId, name, ...rest] = parts;
    if (kind !== 'agents' && kind !== 'teams' && kind !== 'memory' && kind !== 'automations' && kind !== 'skills')
      continue;
    if (
      kind === 'skills'
        ? !isSkillSlug(itemId)
        : kind === 'memory'
          ? !isMemoryOwner(itemId)
          : !ID_RE.test(itemId) || itemId.startsWith('.')
    )
      continue;
    const key = `${kind}/${itemId}`;
    const g = groups.get(key) || { kind, itemId, versions: new Map(), files: new Map() };
    groups.set(key, g);
    if (!rest.length && /^[\w-]+\.json$/.test(name)) {
      try {
        g.versions.set(name.slice(0, -'.json'.length), JSON.parse(Buffer.from(f.data, 'base64').toString('utf8')));
      } catch {
        /* not JSON: left out */
      }
    } else if (kind === 'skills' && /^files-[\w-]+$/.test(name) && rest.length) {
      const vid = name.slice('files-'.length);
      g.files.set(vid, [...(g.files.get(vid) || []), { path: rest.join('/'), data: f.data }]);
    }
  }
  const inBackup = new Set(b.skills.map((s) => s.slug));
  let n = 0;
  for (const g of groups.values()) {
    let dir: string;
    let check: (item: Record<string, unknown>) => unknown;
    if (g.kind === 'agents') {
      dir = projectDir(id, 'versions', 'agents', g.itemId);
      check = (item) => {
        const a = cleanAgentVersion(item, g.itemId);
        return a ? fix.agent(a as unknown as Agent) : null;
      };
    } else if (g.kind === 'teams') {
      dir = projectDir(id, 'versions', 'workflows', g.itemId);
      check = (item) => {
        const t = cleanTeamVersion(item, g.itemId);
        return t ? fix.team(t as unknown as Team) : null;
      };
    } else if (g.kind === 'memory') {
      dir = projectDir(id, 'versions', 'memory', g.itemId);
      check = (item) => cleanMemoryVersion(item, g.itemId);
    } else if (g.kind === 'automations') {
      dir = projectDir(id, 'versions', 'automations', g.itemId);
      check = (item) => cleanAutomation(item, g.itemId);
    } else {
      const slug = skillMap.get(g.itemId) || g.itemId;
      // a deleted skill in the backup whose id a skill here has: not the same skill, so not its history
      if (!inBackup.has(g.itemId) && exists(skillDir(slug))) continue;
      dir = skillVersionsDir(slug);
      check = skillVersionItem(slug);
    }
    const have = new Set(listVersions(dir).map((v) => v.id));
    const fresh = [...g.versions.entries()]
      .map(([vid, raw]) => checkVersion(raw, vid, check))
      .filter((v): v is Version<unknown> => v !== null && !have.has(v.id));
    for (const v of fresh) writeJSON(path.join(ensureDir(dir), `${v.id}.json`), v);
    pruneVersions(dir);
    // the files kept with the versions that stayed
    const kept = new Set(listVersions(dir).map((v) => v.id));
    for (const v of fresh) {
      if (!kept.has(v.id)) continue;
      n++;
      const files = g.files.get(v.id);
      if (files) for (const f of files) writePacked(ensureDir(versionFilesDir(dir, v.id)), f);
    }
  }
  return n;
}
