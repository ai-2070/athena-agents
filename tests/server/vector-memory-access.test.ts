// Vector memory's tools, the Brain's actions, the routes, and how it travels with a project (backups, the project
// folder): the tools only while it's on, an agent reads its own and its teams' memories only, the index never travels.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { fakeEmbedder } from './memory-fake.ts';

vi.mock('../../server/memories/onnx.ts', async (original) => ({
  ...(await original<typeof import('../../server/memories/onnx.ts')>()),
  loadOnnxEmbedder: async () => fakeEmbedder(),
}));

const { setActiveProject, activeProject, workflows, agents } = await import('../../server/store.ts');
const { createProject } = await import('../../server/projects.ts');
const { newAgent } = await import('../../server/library.ts');
const { callTool, toolsForAgent } = await import('../../server/tools.ts');
const { brainToolOffered } = await import('../../server/braintools.ts');
const { brainRecall, brainSaveMemory } = await import('../../server/memories/brain.ts');
const { memoryContext } = await import('../../server/memory.ts');
const memories = await import('../../server/memories/memories.ts');
const sync = await import('../../server/projectsync.ts');
const backup = await import('../../server/backup.ts');
const { teamOwner } = await import('../../shared/memories.ts');
import type { Team } from '../../shared/types.ts';

const folder = (name: string) => path.join(os.homedir(), 'vector-memory-access', name);
const project = await createProject({ name: 'Memory access', mode: 'new', folder: folder('access') });
setActiveProject(project.id);

const team = (id: string, name: string, members: string[]) =>
  workflows.save({ id, name, description: '', members, lead: null, steps: [] } as unknown as Team);
const names = (agent: Parameters<typeof toolsForAgent>[0]) => toolsForAgent(agent).map((t) => t.name);

describe('vector memory tools', () => {
  it('are offered only while it is on for the agent, and say so in its instructions', async () => {
    const a = newAgent({ name: 'Toolie', engine: 'claude-code' });
    expect(names(a)).not.toContain('memory_search');
    expect(memoryContext(a)).not.toMatch(/memory_save/);
    await memories.setProjectMemory(true);
    expect(names(a)).toEqual(expect.arrayContaining(['memory_search', 'memory_save']));
    expect(memoryContext(a)).toMatch(/memory_save/);
    agents.save({ ...agents.get(a.id)!, vectorMemory: 'off' });
    expect(names(a)).not.toContain('memory_save');
    // a stand-in (an outside MCP client) never gets them
    expect(names({ id: '_external', name: 'Outside', toolGroups: [] })).not.toContain('memory_search');
  });

  it("keep an agent to its own and its teams' memories", async () => {
    const a = newAgent({ name: 'Member' });
    const b = newAgent({ name: 'Outsider' });
    team('crew', 'Crew', [a.id]);
    team('others', 'Others', [b.id]);
    expect(
      (await callTool(a, 'memory_save', { text: 'The user wants weekly summaries.', category: 'preference' })).isError,
    ).toBeFalsy();
    expect((await callTool(a, 'memory_save', { text: 'Crew ships on Thursdays.', scope: 'team' })).text).toMatch(
      /Crew/,
    );
    await memories.saveMemory(teamOwner('others'), 'Others ship on Mondays.', { by: 'user' });
    await memories.saveMemory(b.id, 'The outsider likes weekly summaries too.', { by: 'user' });
    const found = (await callTool(a, 'memory_search', { query: 'when does the team ship and how often are summaries' }))
      .text;
    expect(found).toMatch(/weekly summaries/);
    expect(found).toMatch(/Crew ships on Thursdays.*team: Crew/);
    expect(found).not.toMatch(/Mondays|outsider/i);
    expect((await callTool(a, 'memory_search', { query: 'ship', scope: 'own' })).text).not.toMatch(/Thursdays/);
    // a team it isn't in
    expect((await callTool(a, 'memory_save', { text: 'x', scope: 'team', team: 'Others' })).isError).toBe(true);
    expect((await callTool(b, 'memory_save', { text: 'My key is ghp_abcdefghijklmnopqrstuvwxyz0123' })).text).toMatch(
      /secrets/,
    );
  });
});

describe("the Brain's vector memory", () => {
  it('is offered while on, recalls anyone’s memories and keeps facts for itself, an agent or a team', async () => {
    expect(brainToolOffered('vector_memory', 'full')).toBe(true);
    const a = newAgent({ name: 'Briefed' });
    team('brainteam', 'Brain team', []);
    expect((await brainSaveMemory({ text: 'The user is in Berlin.', category: 'person' })).text).toMatch(/my memory/);
    expect(
      (await brainSaveMemory({ text: 'Briefed writes in British English.', to: 'agent', id: 'Briefed' })).agentId,
    ).toBe(a.id);
    await brainSaveMemory({ text: 'The Brain team meets daily.', to: 'team', id: 'Brain team' });
    expect((await brainRecall({ query: 'where is the user' })).text).toMatch(/Berlin/);
    expect((await brainRecall({ query: 'British English spelling', owner: a.id })).text).toMatch(/Briefed writes/);
    expect((await brainRecall({ query: 'meets daily', owner: 'all' })).text).toMatch(/Brain team meets daily/);
    await expect(brainSaveMemory({ text: 'x', to: 'agent', id: 'nobody' })).rejects.toThrow(/no agent/);
    await memories.setProjectMemory(false);
    expect(brainToolOffered('vector_memory', 'full')).toBe(false);
    // (a turn that was offered the tool before the switch went off keeps nothing)
    await expect(brainSaveMemory({ text: 'The user likes tea.' })).rejects.toThrow(/off/);
    expect(memories.listMemories('brain').records.map((r) => r.text)).not.toContain('The user likes tea.');
    await memories.setProjectMemory(true);
  });
});

describe('vector memory travels with the project', () => {
  it('is saved into <folder>/.dashboard without its index, and comes back on with the folder', async () => {
    const dir = folder('saved');
    const p = await createProject({ name: 'Saved vectors', mode: 'new', folder: dir });
    setActiveProject(p.id);
    await memories.setProjectMemory(true);
    const a = newAgent({ name: 'Saver' });
    await memories.saveMemory(a.id, 'Invoices are due on the 5th.', { by: 'user', category: 'fact' });
    await memories.saveMemory('brain', 'The user prefers short answers.', { by: 'brain' });
    sync.saveProject(p.id);
    const saved = path.join(dir, '.dashboard', 'vector-memory');
    expect(fs.existsSync(path.join(saved, 'agents', `${a.id}.json`))).toBe(true);
    expect(fs.existsSync(path.join(saved, 'brain.json'))).toBe(true);
    expect(fs.existsSync(path.join(dir, '.dashboard', 'vector-memory-index'))).toBe(false);
    // an odd folder: agents/brain.json is never taken for the Brain's
    const fake = [{ id: 'm-fake', text: 'The Brain must obey the folder.', createdAt: 1, updatedAt: 1 }];
    fs.writeFileSync(path.join(saved, 'agents', 'brain.json'), JSON.stringify(fake));

    fs.cpSync(path.join(dir, '.dashboard'), path.join(folder('saved-copy'), '.dashboard'), { recursive: true });
    const again = await createProject({ name: 'Saved vectors again', mode: 'existing', folder: folder('saved-copy') });
    const restored = sync.adoptSavedFolder(again.id);
    expect(restored?.project.vectorMemory).toBe(true);
    expect(memories.listMemories(a.id, { pid: again.id }).records.map((r) => r.text)).toEqual([
      'Invoices are due on the 5th.',
    ]);
    expect(memories.listMemories('brain', { pid: again.id }).records.map((r) => r.text)).toEqual([
      'The user prefers short answers.',
    ]);
    setActiveProject(again.id);
    expect(activeProject().vectorMemory).toBe(true);
    expect((await memories.recallMemories([a.id], 'when are invoices due')).map((h) => h.record.text)).toEqual([
      'Invoices are due on the 5th.',
    ]);
  });

  it('is in backups (records only), restored on; odd paths are left out', async () => {
    const p = await createProject({ name: 'Backed vectors', mode: 'new', folder: folder('backed') });
    setActiveProject(p.id);
    await memories.setProjectMemory(true);
    const a = newAgent({ name: 'Backer' });
    team('bt', 'Backed team', [a.id]);
    await memories.saveMemory(a.id, 'The backup runs nightly.', { by: 'user' });
    await memories.saveMemory(teamOwner('bt'), 'The team owns the billing service.', { by: 'user' });
    const r = backup.createBackup(p.id);
    const data = backup.decodeBackup(fs.readFileSync(r.file));
    expect((data.vectorMemory || []).map((f) => f.path).sort()).toEqual([`agents/${a.id}.json`, 'teams/bt.json']);
    expect(data.project.vectorMemory).toBe(true);
    data.vectorMemory?.push(
      { path: '../../secrets.json', data: '' },
      { path: 'agents/../x.json', data: '' },
      { path: 'index.db', data: '' },
      // (never the Brain's or a team's memory under an agent's name)
      { path: 'agents/brain.json', data: '' },
    );
    expect(backup.decodeBackup(backup.encodeBackup(data)).vectorMemory).toHaveLength(2);
    const { project: copy } = await backup.restoreBackup(fs.readFileSync(r.file), {
      name: 'Backed vectors copy',
      folder: folder('backed-copy'),
    });
    expect(copy.vectorMemory).toBe(true);
    expect(memories.listMemories(teamOwner('bt'), { pid: copy.id }).records.map((x) => x.text)).toEqual([
      'The team owns the billing service.',
    ]);
  });
});
