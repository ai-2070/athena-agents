// All dashboard state lives in ./data as plain JSON files you can read, back up or edit.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { EventEmitter } from 'node:events';
import { AsyncLocalStorage } from 'node:async_hooks';
import {
  DATA,
  HOME,
  UnreadableFile,
  dataPath,
  ensureDir,
  exists,
  listFiles,
  readJSON,
  readJSONStrict,
  uid,
  whenUnreadable,
  writeJSON,
} from './util.ts';
import { keepVersion } from './versions.ts';
import type {
  ActivityEntry,
  Agent,
  AgentQuestion,
  Artifact,
  Chat,
  ChatSummary,
  OutboxPost,
  Project,
  Routine,
  RoutineRun,
  SecretKey,
  SecretStatus,
  ServerEvent,
  Settings,
  Team,
  WorkflowRun,
  Automation,
  AutomationRun,
} from '../shared/types.ts';

ensureDir(DATA);

// Everything that happens is broadcast to open browser tabs through this bus.
export const bus = new EventEmitter<{ event: [ServerEvent] }>();
bus.setMaxListeners(100);
// (a chat's events say which project they are from: a copied project has the same agent, team and chat ids)
const PROJECT_EVENTS = new Set([
  'run',
  'queue',
  'loop',
  'compacted',
  'chat-note',
  'brief',
  'team',
  'workflow-run',
  'automation-run',
]);
export const emit = (type: string, payload: Record<string, unknown> = {}) =>
  bus.emit('event', {
    type,
    ...(PROJECT_EVENTS.has(type) && !('projectId' in payload) ? { projectId: activeProject().id } : {}),
    ...payload,
    ts: Date.now(),
  });

// ---------- settings (safe to show) and secrets (never sent to the browser) ----------
const SETTINGS_FILE = dataPath('settings.json');
const SECRETS_FILE = dataPath('secrets.json');

const DEFAULT_SETTINGS: Settings = {
  defaults: {
    engine: 'claude-code',
    claudeModel: 'sonnet',
    openrouterModel: 'anthropic/claude-sonnet-5.5',
    veniceModel: '',
    hermesProfile: '',
    autonomy: 'auto',
  },
  providers: {
    lmstudio: { baseUrl: 'http://127.0.0.1:1234/v1' },
    ollama: { baseUrl: 'http://127.0.0.1:11434/v1' },
    custom: { baseUrl: '', label: 'Custom (OpenAI-compatible)' },
  },
  comfyui: { url: '', workflowDirs: [] },
  paths: {
    blender: '',
    photoshop: '',
    aftereffects: '',
    premiere: '',
    comfyui: '',
    maya: '',
    houdini: '',
    painter: '',
    designer: '',
    resolve: '',
    openscad: '',
    prusaslicer: '',
    orcaslicer: '',
    nvtt: '',
    handbrakecli: '',
    imagemagick: '',
  },
  allowedFolders: [],
  x: { clientId: '' },
  reddit: { clientId: '', username: '' },
  brain: { provider: 'claude', model: 'haiku' },
  brainApproves: true,
  brainSkills: ['self-improvement'],
  brainAnyGitHub: false,
  brainFollowsUp: true,
  brainAccess: 'full',
  sessionSearch: false,
  agentTui: false,
  keepAwake: 'off',
  look: {
    theme: 'system',
    scale: 100,
    accent: 'aegean',
    motion: 'full',
    chatFont: 'serif',
    station: 'balanced',
    sidebar: 'status',
    stationLook: 'classic',
    worldQuality: 'medium',
  },
  telegram: { chatId: '' },
  maxToolSteps: 16,
  costLimitUsdPerRun: 2,
  contextWindowTokens: 0,
  toolResultChars: 24_000,
  favoriteModels: [],
  defaultWorld: '',
  webhooks: {
    on: false,
    port: null,
    publicUrl: '',
    share: 'off',
    toolPaths: { cloudflared: '', tailscale: '' },
    tunnelUrl: '',
    tunnelChanged: false,
  },
};

/** What saveSettings takes: any top-level setting, with its own fields optional too (they are merged in). */
/** A change to the settings: any field, at any depth (saveSettings merges it into what is saved). Lists are whole. */
type Patch<T> = T extends unknown[] ? T : T extends object ? { [K in keyof T]?: Patch<T[K]> } : T;
export type SettingsPatch = Patch<Settings>;

function merge<T>(base: T, over: unknown): T {
  if (Array.isArray(base) || typeof base !== 'object' || base == null) return (over === undefined ? base : over) as T;
  const b = base as Record<string, unknown>;
  const out: Record<string, unknown> = { ...b };
  for (const [k, v] of Object.entries((over || {}) as Record<string, unknown>)) out[k] = k in b ? merge(b[k], v) : v;
  return out as T;
}

// The settings as saved. While settings.json can't be read, the ones last read go on; never read since the start, it is
// the defaults with the Brain held back: what you let it do isn't known. (Saving over the file is refused: writeJSON.)
let lastSettings: Partial<Settings> = { brainAccess: 'ask', brainApproves: false };
function savedSettings(): Partial<Settings> {
  try {
    const raw = readJSONStrict<Partial<Settings> | null>(SETTINGS_FILE, null) || {};
    lastSettings = structuredClone(raw);
    return raw;
  } catch (e) {
    if (!(e instanceof UnreadableFile)) throw e;
    return structuredClone(lastSettings);
  }
}

export function getSettings(): Settings {
  const raw = savedSettings();
  const s = merge(DEFAULT_SETTINGS, raw);
  // brainTools (full, ask or off: only its MCP tools) became brainAccess (all its tools); off asked for control,
  // so it is Ask first now, not a Brain that can't build teams
  const old = (raw as { brainTools?: unknown }).brainTools;
  if (raw.brainAccess === undefined && (old === 'ask' || old === 'off')) s.brainAccess = 'ask';
  delete (s as { brainTools?: unknown }).brainTools;
  // look.station was once the voxel look ("classic" or "world"); it is the map's quality now
  const look: unknown = raw.look?.station;
  if (look === 'classic' || look === 'world')
    s.look = { ...s.look, station: DEFAULT_SETTINGS.look.station, stationLook: raw.look?.stationLook || look };
  return s;
}

export function saveSettings(patch: SettingsPatch): Settings {
  const next = merge(getSettings(), patch);
  writeJSON(SETTINGS_FILE, next);
  emit('settings');
  return next;
}

export type Secrets = Partial<Record<SecretKey, string>>;

export function getSecrets(): Secrets {
  return readJSON<Secrets>(SECRETS_FILE, {});
}

export function setSecret(key: SecretKey, value: string | null | undefined) {
  const s = getSecrets();
  if (value == null || value === '') delete s[key];
  else s[key] = value;
  writeJSON(SECRETS_FILE, s);
  emit('settings');
}

export function secretStatus(): SecretStatus {
  const s = getSecrets();
  const out: Partial<SecretStatus> = {};
  for (const k of [
    'openrouterKey',
    'veniceKey',
    'anthropicKey',
    'customKey',
    'xClientSecret',
    'telegramBotToken',
    'discordWebhook',
    'redditClientSecret',
  ] as const) {
    const v = s[k];
    out[k] = v ? { set: true, hint: `…${String(v).slice(-4)}` } : { set: false };
  }
  return out as SecretStatus;
}

export interface GatewaySecrets {
  /** Telegram bot token, Slack bot token (xoxb-) or Discord bot token. */
  botToken?: string;
  /** Slack app-level token (xapp-), for Socket Mode. */
  appToken?: string;
}

// Global, outside project exports and versions, just like provider secrets.
const GATEWAY_SECRETS_FILE = dataPath('gateway-secrets.json');

export function getGatewaySecrets(instanceId: string): GatewaySecrets {
  const records = gatewaySecretRecords();
  return Object.hasOwn(records, instanceId) ? records[instanceId] : {};
}

export function setGatewaySecrets(instanceId: string, value: GatewaySecrets | null): void {
  if (!/^[a-zA-Z0-9_-]+$/.test(instanceId)) throw new Error('Invalid gateway instance ID.');
  const records = gatewaySecretRecords();
  if (value === null) delete records[instanceId];
  else Object.defineProperty(records, instanceId, { value, enumerable: true, configurable: true, writable: true });
  writeJSON(GATEWAY_SECRETS_FILE, records);
  emit('gateways', { id: instanceId });
}

function gatewaySecretRecords(): Record<string, GatewaySecrets> {
  const records = fs.existsSync(GATEWAY_SECRETS_FILE)
    ? readJSON<Record<string, GatewaySecrets>>(GATEWAY_SECRETS_FILE)
    : {};
  if (!records || typeof records !== 'object' || Array.isArray(records))
    throw Object.assign(
      new Error('Saved gateway credentials are unreadable. Restore them before changing gateway setup.'),
      { status: 503 },
    );
  return records;
}

// A token the local MCP bridge uses to call back into the dashboard.
export function internalToken(): string {
  const file = dataPath('.internal-token');
  try {
    return fs.readFileSync(file, 'utf8').trim();
  } catch {
    const t = crypto.randomBytes(24).toString('hex');
    fs.writeFileSync(file, t);
    return t;
  }
}

// ---------- projects ----------
// A project has its own agents, branches, runs and chats (data/projects/<id>/) and a Brain:
// a real folder with the project's files, notes and (optionally) its GitHub repo.
const PROJECTS_FILE = dataPath('projects.json');
const DEFAULT_PROJECT = (): Project => ({
  id: 'default',
  name: 'My workspace',
  brainPath: defaultBrain(),
  repo: '',
  createdAt: Date.now(),
});
// The default project's folder. One made when the app was called Blacksite is used if it's there, so a
// fresh profile (the desktop app beside the browser version) still finds the copy saved in it.
function defaultBrain(): string {
  const now = path.join(HOME, 'Documents', 'Athena Agents', 'My workspace');
  const before = path.join(HOME, 'Documents', 'Blacksite', 'My workspace');
  return !exists(now) && exists(before) ? before : now;
}

let madeDefault = false;
// The list as it was last read, for while projects.json can't be: what runs goes on, and nothing is written over the
// file. Never read since the start: the default project stands in, so the app opens and can say so.
let lastProjects: Project[] | null = null;
let standIn: Project | null = null;
export function listProjects(): Project[] {
  let list: unknown;
  try {
    list = readJSONStrict<unknown>(PROJECTS_FILE, null);
    // (something else than a list: a file changed by hand, left alone too)
    if (list !== null && !Array.isArray(list)) throw new UnreadableFile(PROJECTS_FILE);
  } catch (e) {
    if (!(e instanceof UnreadableFile)) throw e;
    return lastProjects ? structuredClone(lastProjects) : [structuredClone((standIn ??= DEFAULT_PROJECT()))];
  }
  standIn = null;
  if (list && (list as Project[]).length) {
    lastProjects = structuredClone(list as Project[]);
    return list as Project[];
  }
  const first = [DEFAULT_PROJECT()];
  writeJSON(PROJECTS_FILE, first);
  madeDefault = true;
  return first;
}
/** projects.json couldn't be read since the start, so the one project listed only stands in for what is in it: its
 *  folder may hold another one's saved copy, which mustn't be saved over. */
export const projectsStandIn = (): boolean => (listProjects(), standIn !== null);

/** A project by its id; one that isn't there is refused as a 404 (the routes answer it in these words). */
export function projectById(id: string): Project {
  const p = listProjects().find((x) => x.id === id);
  if (!p) throw Object.assign(new Error('That project is unavailable.'), { status: 404 });
  return p;
}

/** Was the default project just made (a fresh data folder)? Says so once: see projectsync's adoptSavedFolder. */
export function takeNewDefaultProject(): Project | null {
  if (!madeDefault) return null;
  madeDefault = false;
  return listProjects().find((p) => p.id === DEFAULT_PROJECT().id) ?? null;
}

export function saveProjects(list: Project[]) {
  // (a list made from the stand-in isn't the user's, even if the file reads again by now)
  if (standIn) throw new UnreadableFile(PROJECTS_FILE);
  const saved = readJSONStrict<unknown>(PROJECTS_FILE, null);
  if (saved !== null && !Array.isArray(saved)) throw new UnreadableFile(PROJECTS_FILE);
  writeJSON(PROJECTS_FILE, list);
  emit('projects');
}

/**
 * The order projects are listed in (the project menu, and the Up / Down arrow keys on the Station). `ids` is the new order;
 * projects it leaves out keep their relative order after it, and ids that are not projects are ignored. Returns the list.
 */
export function reorderProjects(ids: unknown): Project[] {
  const list = listProjects();
  const want = (Array.isArray(ids) ? ids : []).filter((x): x is string => typeof x === 'string');
  const byId = new Map(list.map((p) => [p.id, p]));
  const first = [...new Set(want)].map((id) => byId.get(id)).filter((p): p is Project => !!p);
  const next = [...first, ...list.filter((p) => !first.includes(p))];
  if (next.some((p, i) => p !== list[i])) saveProjects(next);
  return next;
}

/** Throws when the project list or the settings can't be read (UnreadableFile): for work that changes both, before it
 *  does half of it. */
export function checkProjectsReadable(): void {
  readJSONStrict<unknown>(SETTINGS_FILE, null);
  readJSONStrict<unknown>(PROJECTS_FILE, null);
}

// Work that started in one project keeps working there (an agent run, a workflow), even if you open
// another project meanwhile. withProject() pins the project for fn and everything it starts, sync or
// async; inside it, activeProject() and projectData() mean that project instead of the open one.
const pinned = new AsyncLocalStorage<Project>();

export function withProject<T>(p: Project, fn: () => T): T {
  return pinned.run(p, fn);
}

/** The project the current work belongs to: the pinned one inside withProject(), else the one open in the dashboard. */
export function activeProject(): Project {
  const list = listProjects();
  const pin = pinned.getStore();
  // (pinned and since renamed or moved: the fresh copy; removed: the copy it started with)
  if (pin) return list.find((p) => p.id === pin.id) || pin;
  const id = savedSettings().activeProject;
  return list.find((p) => p.id === id) || list[0];
}

/** The project open in the dashboard right now, even inside withProject() (to notice a switch). */
export function openProject(): Project {
  return pinned.exit(activeProject);
}

// How many times another project was opened. Work that outlives a switch can tell it happened even
// if you came back to its project since.
let switches = 0;
export const projectSwitches = (): number => switches;

export function setActiveProject(id: string): Project {
  const p = listProjects().find((x) => x.id === id);
  if (!p) throw new Error('No such project.');
  const from = openProject().id;
  writeJSON(SETTINGS_FILE, { ...readJSONStrict<Partial<Settings>>(SETTINGS_FILE, {}), activeProject: id });
  if (from !== id) switches++;
  emit('project', { id });
  return p;
}

// Where the active (or pinned) project keeps its dashboard data.
export const projectData = (...p: string[]): string => dataPath('projects', activeProject().id, ...p);

// Older installs kept agents etc. at the top of data/: move them into the first project once.
export function migrateLayout() {
  if (projectsStandIn()) return;
  const target = dataPath('projects', listProjects()[0].id);
  for (const name of ['agents', 'workflows', 'runs', 'chats', 'knowledge', 'workspaces']) {
    const from = dataPath(name);
    const to = path.join(target, name);
    if (exists(from) && !exists(to)) {
      ensureDir(target);
      fs.renameSync(from, to);
    }
  }
}

// ---------- simple JSON collections: one file per item ----------
/** What every collection item has. save() fills these in. */
export interface StoredItem {
  id: string;
  createdAt?: number;
  updatedAt?: number;
}

export interface Collection<T extends StoredItem> {
  readonly dir: string;
  /** Where an item's old versions are kept (versioned collections only). */
  versionsDir(id?: string): string | null;
  /** Fields that don't count as a change (versioned collections only). */
  readonly versionIgnore: readonly string[];
  list(): T[];
  get(id: string | null | undefined): T | null;
  /** Gives the item an id (if it has none) and timestamps, writes it and returns the same object. */
  save(item: Partial<T>): T;
  remove(id: string): void;
}

// versioned: keep the version an item had before each change and before it's deleted (see versions.ts);
// ignore: fields that change by themselves (timestamps, where it sits on the map) and aren't a new version.
export function collection<T extends StoredItem>(
  name: string,
  { global = false, versioned = false, ignore = [] }: { global?: boolean; versioned?: boolean; ignore?: string[] } = {},
): Collection<T> {
  const dirOf = () => ensureDir(global ? dataPath(name) : projectData(name));
  const versionIgnore = ['updatedAt', 'createdAt', ...ignore];
  const versionsDir = (id = '') =>
    versioned ? (global ? dataPath('versions', name, id) : projectData('versions', name, id)) : null;
  const file = (id: string) => path.join(dirOf(), `${id}.json`);
  // ids name files: no path separators
  const okId = (id: string | null | undefined): id is string => !!id && !/[\\/]/.test(id);
  return {
    get dir() {
      return dirOf();
    },
    versionsDir,
    versionIgnore,
    list() {
      const dir = dirOf();
      return listFiles(dir, (n) => n.endsWith('.json'))
        .map((n) => readJSON<T>(path.join(dir, n)))
        .filter((x): x is T => Boolean(x));
    },
    get(id) {
      if (!okId(id)) return null;
      return readJSON<T>(file(id));
    },
    save(item) {
      const it = item as Partial<StoredItem>;
      if (!it.id) it.id = uid();
      if (!okId(it.id)) throw Object.assign(new Error('Invalid id'), { status: 400 });
      if (versioned) {
        const before = readJSON<T>(file(it.id));
        if (before) keepVersion(versionsDir(it.id)!, before, item as T, { ignore: versionIgnore });
      }
      it.updatedAt = Date.now();
      it.createdAt ??= it.updatedAt;
      writeJSON(file(it.id), item, { whole: true });
      emit(`${name}`, { id: it.id });
      return item as T;
    },
    remove(id) {
      if (!okId(id)) return;
      if (versioned) {
        const before = readJSON<T>(file(id));
        if (before) keepVersion(versionsDir(id)!, before, null, { deleted: true });
      }
      try {
        fs.unlinkSync(file(id));
      } catch {
        /* gone */
      }
      emit(`${name}`, { id, removed: true });
    },
  };
}

// (a workflow run and its steps are in shared/types.ts)
export type { WorkflowRun, WorkflowRunStep } from '../shared/types.ts';

// (an agent's last model and pin, and a team's place on the map and last scheduled run, aren't versions)
export const agents = collection<Agent>('agents', {
  versioned: true,
  ignore: ['lastModel', 'lastModelAt', 'pinned', 'picture'],
});
/** Always allow: these tools (or engine permissions) go by without asking for this agent from now on. */
export function rememberAlwaysAllow(agentId: string, keys: string[]): void {
  const fresh = agents.get(agentId);
  if (!fresh) return;
  fresh.alwaysAllow = [...new Set([...(fresh.alwaysAllow || []), ...keys])];
  agents.save(fresh);
}
export const workflows = collection<Team>('workflows', {
  versioned: true,
  ignore: ['pos', 'rot', 'angle', 'lastScheduledAt', 'state', 'last'],
});
export const runs = collection<WorkflowRun>('runs');
export const routines = collection<Routine>('routines');
export const routineRuns = collection<RoutineRun>('routine-runs');
// (whether it's on, and when it last ran, aren't versions of what it does)
export const automations = collection<Automation>('automations', {
  versioned: true,
  ignore: ['enabled', 'lastScheduledAt', 'tested'],
});
export const automationRuns = collection<AutomationRun>('automation-runs');
export const outbox = collection<OutboxPost>('outbox'); // each project has its own Outbox

/**
 * The Outbox used to be one for every project (data/outbox). Moves what is left there into the project
 * each post's author belongs to, or the open project when that agent is gone. Returns how many moved.
 */
export function migrateGlobalOutbox(): number {
  const dir = dataPath('outbox');
  let files: string[];
  try {
    files = fs.readdirSync(dir).filter((f) => f.endsWith('.json'));
  } catch {
    return 0;
  }
  const projects = listProjects();
  let moved = 0;
  for (const f of files) {
    const from = path.join(dir, f);
    const post = readJSON<Partial<OutboxPost>>(from, {});
    const owner =
      typeof post.agentId === 'string' && /^[\w-]+$/.test(post.agentId)
        ? projects.find((p) => exists(dataPath('projects', p.id, 'agents', `${post.agentId}.json`)))
        : undefined;
    const to = path.join(ensureDir(dataPath('projects', owner?.id || activeProject().id, 'outbox')), f);
    if (exists(to)) fs.rmSync(from, { force: true });
    else fs.renameSync(from, to);
    moved++;
  }
  try {
    fs.rmdirSync(dir);
  } catch {
    /* not empty: leave it */
  }
  if (moved) emit('outbox');
  return moved;
}
export const artifacts = collection<Artifact>('artifacts'); // what a project's teams finished
export const questions = collection<AgentQuestion>('questions'); // what agents asked you (ask_user), shown in the Outbox

// Chats are stored per agent: data/chats/<agentId>/<chatId>.json
const SAFE_ID = /^[\w-]+$/;
export const chats = {
  dir(agentId: string): string {
    if (!SAFE_ID.test(String(agentId))) throw Object.assign(new Error('Invalid agent id'), { status: 400 });
    return ensureDir(projectData('chats', agentId));
  },
  list(agentId: string): ChatSummary[] {
    const dir = this.dir(agentId);
    return listFiles(dir, (n) => n.endsWith('.json'))
      .map((n) => readJSON<Chat>(path.join(dir, n)))
      .filter((c): c is Chat => Boolean(c))
      .map(({ id, title, updatedAt, createdAt, items, teamId, conversationId }) => ({
        id,
        title,
        updatedAt,
        createdAt,
        count: items?.length || 0,
        teamId: teamId || null,
        ...(conversationId ? { conversationId } : {}),
      }))
      .sort((a, b) => b.updatedAt - a.updatedAt);
  },
  /** Every chat whole, newest first, each file read once (list and then get would read it twice). Only
   *  chats saved under their own id: what get would find. */
  all(agentId: string): Chat[] {
    const dir = this.dir(agentId);
    return listFiles(dir, (n) => n.endsWith('.json'))
      .map((n) => ({ n, chat: readJSON<Chat>(path.join(dir, n)) }))
      .filter(
        (x): x is { n: string; chat: Chat } =>
          !!x.chat && typeof x.chat.id === 'string' && SAFE_ID.test(x.chat.id) && x.n === `${x.chat.id}.json`,
      )
      .map((x) => x.chat)
      .sort((a, b) => b.updatedAt - a.updatedAt);
  },
  get(agentId: string, chatId: string | null | undefined): Chat | null {
    if (!chatId || !SAFE_ID.test(chatId)) return null;
    return readJSON<Chat>(path.join(this.dir(agentId), `${chatId}.json`));
  },
  create(agentId: string, title = 'New chat', teamId: string | null = null, conversationId?: string): Chat {
    const chat: Chat = {
      id: uid('c'),
      agentId,
      title,
      items: [],
      sessionId: null,
      ...(teamId ? { teamId } : {}),
      ...(conversationId ? { conversationId } : {}),
      createdAt: Date.now(),
      updatedAt: Date.now(),
    };
    return this.save(chat);
  },
  save(chat: Chat): Chat {
    chat.updatedAt = Date.now();
    writeJSON(path.join(this.dir(chat.agentId), `${chat.id}.json`), chat, { whole: true });
    // project: whose chat this is, for the auto-save (a run can outlive a project switch)
    emit('chats', { agentId: chat.agentId, chatId: chat.id, project: activeProject().id });
    return chat;
  },
  remove(agentId: string, chatId: string) {
    if (!SAFE_ID.test(String(chatId))) return;
    try {
      fs.unlinkSync(path.join(this.dir(agentId), `${chatId}.json`));
    } catch {
      /* gone */
    }
    // the images its tool calls returned (see toolimages.ts)
    fs.rmSync(projectData('tool-images', agentId, chatId), { recursive: true, force: true });
    emit('chats', { agentId, chatId, removed: true, project: activeProject().id });
  },
};

// ---------- activity log ----------
const ACTIVITY_FILE = dataPath('activity.jsonl');
const recent: ActivityEntry[] = [];
try {
  const lines = fs.readFileSync(ACTIVITY_FILE, 'utf8').trim().split('\n').slice(-300);
  for (const l of lines) {
    try {
      recent.push(JSON.parse(l) as ActivityEntry);
    } catch {
      /* skip */
    }
  }
} catch {
  /* first run */
}

export function log(kind: string, text: unknown, extra: Record<string, unknown> = {}): ActivityEntry {
  const entry: ActivityEntry = { id: uid('a'), kind, text: String(text).slice(0, 1000), ...extra, ts: Date.now() };
  recent.push(entry);
  if (recent.length > 500) recent.splice(0, recent.length - 500);
  try {
    fs.appendFileSync(ACTIVITY_FILE, JSON.stringify(entry) + '\n');
  } catch {
    /* disk full or locked: keep going */
  }
  emit('activity', { entry });
  return entry;
}

// (so you see why something is missing; the page shows it too: server/api/status.ts)
whenUnreadable((e) => void log('error', e.notice));

export function activity(limit = 100): ActivityEntry[] {
  return recent.slice(-limit).reverse();
}
