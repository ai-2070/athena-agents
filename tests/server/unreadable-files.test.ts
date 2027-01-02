// Saved files that are there but can't be read (a stray comma, a mark at the start, another program holding them): the
// app opens and says so, what can be read still works, and nothing is ever written over what is in them.
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { dataPath } from '../../server/util.ts';

const projectsFile = dataPath('projects.json');
const settingsFile = dataPath('settings.json');
const shopFolder = path.join(process.env.HOME!, 'shop');
const projectList = JSON.stringify([
  { id: 'shop-1', name: 'Shop', brainPath: shopFolder, repo: '', createdAt: 1 },
  { id: 'blog-1', name: 'Blog', brainPath: path.join(process.env.HOME!, 'blog'), repo: '', createdAt: 2 },
]);
// (damaged before anything has read them, as at the start of the app)
fs.writeFileSync(projectsFile, `${projectList},`);
fs.writeFileSync(settingsFile, '{"brainAccess": "read", "maxToolSteps": 40,}');
const store = await import('../../server/store.ts');
const projects = await import('../../server/projects.ts');
const sync = await import('../../server/projectsync.ts');
const { appState } = await import('../../server/api/status.ts');
const { rpcError } = await import('../../server/rpc.ts');

const thrown = (fn: () => unknown): Error => {
  try {
    fn();
  } catch (e) {
    return e as Error;
  }
  throw new Error('nothing was thrown');
};

describe('at the start', () => {
  it('opens with the default project in place of the list, and says which files', () => {
    expect(store.listProjects().map((p) => p.name)).toEqual(['My workspace']);
    expect(store.activeProject().name).toBe('My workspace');
    expect(appState().unreadable).toEqual(
      expect.arrayContaining([expect.stringContaining(projectsFile), expect.stringContaining(settingsFile)]),
    );
    expect(store.activity().filter((a) => /can't be read/.test(a.text)).length).toBeGreaterThanOrEqual(2);
  });

  it('holds the Brain back while what it may do is unknown', () => {
    expect(store.getSettings()).toMatchObject({ brainAccess: 'ask', brainApproves: false, maxToolSteps: 16 });
  });

  it('refuses every change to them in plain words, as a 503', async () => {
    const e = thrown(() => store.saveSettings({ maxToolSteps: 20 }));
    expect(e.message).toContain(`settings.json can't be read, so nothing was changed`);
    expect(rpcError(e).message).toBe(e.message);
    expect((e as Error & { status?: number }).status).toBe(503);
    expect(() => store.saveProjects([])).toThrow(/projects\.json/);
    expect(() => store.setActiveProject('default')).toThrow(/settings\.json/);
    await expect(projects.createProject({ name: 'New', mode: 'new' })).rejects.toThrow(/can't be read/);
    expect(() => projects.touch('default')).toThrow(/projects\.json/);
    expect(fs.readFileSync(projectsFile, 'utf8')).toBe(`${projectList},`);
    expect(fs.readFileSync(settingsFile, 'utf8')).toContain('"maxToolSteps": 40,}');
  });

  it("doesn't save the stand-in project over a folder", () => {
    const folder = store.activeProject().brainPath;
    fs.mkdirSync(folder, { recursive: true });
    expect(sync.saveProject('default')).toBeNull();
    expect(fs.existsSync(path.join(folder, '.dashboard'))).toBe(false);
  });

  it('a list made while it stood in is not saved, even once the file reads again', () => {
    const list = store.listProjects();
    fs.writeFileSync(projectsFile, projectList);
    expect(() => store.saveProjects(list)).toThrow(/projects\.json/);
    expect(store.listProjects().map((p) => p.name)).toEqual(['Shop', 'Blog']);
    fs.writeFileSync(settingsFile, '\uFEFF{"brainAccess": "read", "maxToolSteps": 40}');
    expect(store.getSettings()).toMatchObject({ brainAccess: 'read', maxToolSteps: 40 });
    expect(store.saveSettings({ brainFollowsUp: false })).toMatchObject({ brainAccess: 'read', maxToolSteps: 40 });
    expect(appState().unreadable).toEqual([]);
  });
});

describe('while it runs', () => {
  afterEach(() => void fs.writeFileSync(projectsFile, projectList));

  it('goes on with the projects and settings it last read', () => {
    store.listProjects();
    fs.writeFileSync(projectsFile, '[');
    expect(store.listProjects().map((p) => p.name)).toEqual(['Shop', 'Blog']);
    expect(() => projects.updateProject('shop-1', { name: 'Store' })).toThrow(/projects\.json/);
    // (something else than a list isn't one to replace either)
    fs.writeFileSync(projectsFile, '{"projects": []}');
    expect(store.listProjects().map((p) => p.name)).toEqual(['Shop', 'Blog']);
    expect(() => projects.updateProject('shop-1', { name: 'Store' })).toThrow(/projects\.json/);
    expect(fs.readFileSync(projectsFile, 'utf8')).toBe('{"projects": []}');
    const saved = fs.readFileSync(settingsFile, 'utf8');
    fs.writeFileSync(settingsFile, saved.slice(0, -5));
    expect(store.getSettings().brainAccess).toBe('read');
    fs.writeFileSync(settingsFile, saved);
  });

  it("leaves a project folder's good copy alone while a file of the project can't be read", async () => {
    const folder = path.join(process.env.HOME!, 'bakery');
    const p = await projects.createProject({ name: 'Bakery', mode: 'new', folder });
    const agent = store.agents.save({ name: 'Ana' });
    const chat = store.chats.create(agent.id);
    fs.writeFileSync(store.projectData('board.json'), '{"tasks": [{"id": "t1"}]}');
    expect(sync.saveProject(p.id)).toMatchObject({ agents: 1 });
    const saved = () => JSON.parse(fs.readFileSync(path.join(folder, '.dashboard', 'project.json'), 'utf8'));
    for (const file of [store.projectData('board.json'), path.join(store.agents.dir, `${agent.id}.json`)]) {
      const good = fs.readFileSync(file, 'utf8');
      fs.writeFileSync(file, '{"damaged');
      expect(sync.saveProject(p.id)?.error).toContain(file);
      expect(saved()).toMatchObject({ agents: [{ name: 'Ana' }], board: { tasks: [{ id: 't1' }] } });
      fs.writeFileSync(file, good);
    }
    const copy = path.join(folder, '.dashboard', 'chats', agent.id, `${chat.id}.json`);
    const before = fs.readFileSync(copy, 'utf8');
    fs.writeFileSync(path.join(store.chats.dir(agent.id), `${chat.id}.json`), '\0\0\0');
    expect(sync.saveProject(p.id)?.error).toBeUndefined();
    expect(fs.readFileSync(copy, 'utf8')).toBe(before);
    store.setActiveProject('shop-1');
    projects.removeProject(p.id);
  });

  it('backs up everything else, says what is missing, and deletes no project on such a backup', async () => {
    const backup = await import('../../server/backup.ts');
    const folder = path.join(process.env.HOME!, 'cafe');
    const p = await projects.createProject({ name: 'Cafe', mode: 'new', folder });
    const [ana, ben] = ['Ana', 'Ben'].map((name) => store.agents.save({ name }));
    const chat = store.chats.create(ana.id);
    const past = store.projectData('past-chats', 'brain', 'c-1.json');
    const memory = store.projectData('vector-memory', 'brain.json');
    const skill = dataPath('skills', 'menu', 'SKILL.md');
    for (const f of [past, memory, skill]) fs.mkdirSync(path.dirname(f), { recursive: true });
    fs.writeFileSync(skill, '---\nname: Menu\ndescription: Use it.\n---\n\nSteps.');
    fs.writeFileSync(path.join(folder, 'notes', 'held.md'), 'Held');
    fs.writeFileSync(path.join(folder, 'notes', 'fine.md'), 'Fine');
    const damaged = [
      path.join(store.agents.dir, `${ben.id}.json`),
      path.join(store.chats.dir(ana.id), `${chat.id}.json`),
      store.projectData('board.json'),
      past,
      memory,
    ];
    for (const f of damaged) fs.writeFileSync(f, '{"damaged');
    const layout = store.projectData('layout.json');
    fs.writeFileSync(layout, '\0\0'); // (what a power cut can leave)
    const real = fs.readFileSync;
    const spy = vi.spyOn(fs, 'readFileSync').mockImplementation(((f: fs.PathOrFileDescriptor, o?: never) => {
      if (String(f).endsWith('held.md')) throw Object.assign(new Error('EBUSY'), { code: 'EBUSY' });
      return real(f, o);
    }) as typeof fs.readFileSync);
    const missing = [
      ...[...damaged, layout].map((f) => path.relative(dataPath(), f).split(path.sep).join('/')),
      'notes/held.md',
    ].sort();
    let made: ReturnType<typeof backup.createBackup>;
    try {
      made = backup.createBackup(p.id);
    } finally {
      spy.mockRestore();
    }
    expect(made.unreadable).toEqual(missing);
    expect(made.summary.unreadable).toEqual({ count: missing.length, files: missing });
    // in the backup's own record too: its first lines, and inside
    expect(backup.listBackups().find((b) => b.name === made.name)?.summary?.unreadable?.count).toBe(missing.length);
    const data = backup.decodeBackup(fs.readFileSync(made.file));
    expect(data.unreadable).toEqual(missing);
    expect(data.agents.map((a) => a.name)).toEqual(['Ana']);
    expect(data.brain.map((f) => f.path)).toContain('notes/fine.md');
    expect(data.skills.map((s) => s.slug)).toContain('menu');
    const { restored } = await backup.restoreBackup(fs.readFileSync(made.file), { name: 'Cafe again' });
    expect(restored).toMatchObject({ agents: 1, unreadable: missing });

    // deleting promises a complete backup first
    expect(() => backup.backupAndDeleteProject(p.id)).toThrow(/Nothing was deleted: .*6 files of the project can't/);
    expect(store.listProjects().some((x) => x.id === p.id)).toBe(true);
    expect(fs.existsSync(damaged[0])).toBe(true);
    for (const f of [...damaged, layout]) fs.rmSync(f);
    const whole = backup.backupAndDeleteProject(p.id);
    expect(whole.backup.unreadable).toBeUndefined();
    store.setActiveProject('shop-1');
  });

  it('does not push older copies out of the project folder with incomplete saves', async () => {
    const folder = path.join(process.env.HOME!, 'florist');
    const p = await projects.createProject({ name: 'Florist', mode: 'new', folder });
    const agent = store.agents.save({ name: 'Flora' });
    sync.saveProject(p.id);
    const file = path.join(store.agents.dir, `${agent.id}.json`);
    const good = fs.readFileSync(file, 'utf8');
    for (const text of ['{"damaged', '\0\0\0']) {
      fs.writeFileSync(file, text);
      expect(sync.saveProject(p.id)?.error).toContain(file);
    }
    expect(fs.existsSync(path.join(folder, '.dashboard', 'backups'))).toBe(false);
    expect(sync.peek(folder)).toMatchObject({ agents: 1 });
    fs.writeFileSync(file, good);
    expect(sync.saveProject(p.id)?.error).toBeUndefined();
    store.setActiveProject('shop-1');
  });

  it('keeps the other keys and accounts', async () => {
    store.setSecret('openrouterKey', 'sk-or-1');
    const file = dataPath('secrets.json');
    const damaged = fs.readFileSync(file, 'utf8').replace(/\}\s*$/, ',}');
    fs.writeFileSync(file, damaged);
    expect(() => store.setSecret('veniceKey', 'v')).toThrow(/secrets\.json/);
    expect(fs.readFileSync(file, 'utf8')).toBe(damaged);

    const { setAutopost } = await import('../../server/social.ts');
    const { disconnectReddit } = await import('../../server/reddit.ts');
    const accounts = dataPath('accounts.json');
    fs.writeFileSync(accounts, '{"x": {"1": {"username": "me"}}, "reddit": {}');
    expect(() => disconnectReddit('r1')).toThrow(/accounts\.json/);
    expect(() => setAutopost('1', true)).toThrow();
    expect(fs.readFileSync(accounts, 'utf8')).toBe('{"x": {"1": {"username": "me"}}, "reddit": {}');
  });

  it('keeps a damaged agent, chat, board, team chat, Brain chat and MCP list', async () => {
    const agent = store.agents.save({ name: 'Ana', engine: 'claude-code' });
    const chat = store.chats.create(agent.id);
    const boardFile = store.projectData('board.json');
    const files = {
      agent: path.join(store.agents.dir, `${agent.id}.json`),
      chat: path.join(store.chats.dir(agent.id), `${chat.id}.json`),
      board: boardFile,
      brain: store.projectData('brain-chat.json'),
      team: store.projectData('teamchats', 'team-1.json'),
      mcp: dataPath('mcp.json'),
      tasks: store.projectData('tasks.json'),
    };
    fs.mkdirSync(path.dirname(files.team), { recursive: true });
    for (const f of Object.values(files)) fs.writeFileSync(f, '{"kept": "this",');
    const { addBoardTask } = await import('../../server/taskboard.ts');
    const { addBrainNote } = await import('../../server/overseer.ts');
    const { postSystem } = await import('../../server/teams.ts');
    const { saveServer } = await import('../../server/mcp.ts');
    store.workflows.save({ id: 'team-1', name: 'Team', members: [agent.id] });
    expect(() => store.agents.save(agent)).toThrow(/can't be read/);
    expect(() => store.chats.save(chat)).toThrow(/can't be read/);
    const project = store.activeProject().id;
    expect(() => addBoardTask(project, { title: 'T' })).toThrow(/board\.json/);
    expect(() => addBrainNote(project, 'hello')).toThrow(/brain-chat\.json/);
    expect(() => postSystem('team-1', 'hello')).toThrow(/team-1\.json/);
    expect(() => saveServer('files', { command: 'npx' })).toThrow(/mcp\.json/);
    for (const f of Object.values(files)) expect(fs.readFileSync(f, 'utf8')).toBe('{"kept": "this",');
  });
});
