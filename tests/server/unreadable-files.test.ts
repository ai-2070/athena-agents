// Saved files that are there but can't be read (a stray comma, a mark at the start, another program holding them): the
// app opens and says so, what can be read still works, and nothing is ever written over what is in them.
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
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
