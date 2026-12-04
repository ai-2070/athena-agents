// Recall: before a turn, the memories that fit go in front of the message the engine gets, fenced as notes from
// earlier chats, never into the saved message or the instructions; once per engine session.
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { fakeEmbedder } from './memory-fake.ts';
import type { EngineRunArgs } from '../../server/engines/index.ts';

vi.mock('../../server/memories/onnx.ts', async (original) => ({
  ...(await original<typeof import('../../server/memories/onnx.ts')>()),
  loadOnnxEmbedder: async () => fakeEmbedder(),
}));

// Codex as a fake: it remembers what each run was sent and starts a session on the first.
const runs: { text: string; systemPrompt: string }[] = [];
vi.mock('../../server/engines/codex.ts', () => ({
  run: async ({ chat, text, systemPrompt }: EngineRunArgs) => {
    runs.push({ text, systemPrompt });
    chat.sessionId ||= 'codex-session';
    return { text: 'ok' };
  },
  status: () => ({ installed: true, loggedIn: true }),
  terminalPromptFile: () => '',
}));

const { chats, setActiveProject, workflows } = await import('../../server/store.ts');
const { createProject } = await import('../../server/projects.ts');
const { newAgent } = await import('../../server/library.ts');
const { startRun } = await import('../../server/engines/index.ts');
const memories = await import('../../server/memories/memories.ts');
const records = await import('../../server/memories/records.ts');
const { teamOwner } = await import('../../shared/memories.ts');
import type { ChatItem, Team } from '../../shared/types.ts';

const project = await createProject({
  name: 'Recall',
  mode: 'new',
  folder: path.join(os.homedir(), 'vector-memory-recall', 'recall'),
});
setActiveProject(project.id);

const send = async (agentId: string, chatId: string, text: string) => {
  const agent = (await import('../../server/store.ts')).agents.get(agentId)!;
  const run = startRun(agent, chats.get(agentId, chatId)!, text);
  await run.promise;
  return runs.at(-1)!;
};
const lastUser = (agentId: string, chatId: string) =>
  chats.get(agentId, chatId)!.items.findLast((i): i is Extract<ChatItem, { type: 'user' }> => i.type === 'user')!;

describe('recall', () => {
  it('puts what fits in front of the message, not in its saved text or the instructions, once per session', async () => {
    await memories.setProjectMemory(true);
    const a = newAgent({ name: 'Recaller', engine: 'codex' });
    workflows.save({
      id: 'rt',
      name: 'Recall team',
      description: '',
      members: [a.id],
      lead: null,
      steps: [],
    } as unknown as Team);
    const mine = (
      await memories.saveMemory(a.id, 'The user wants every report as a table.', { by: 'user', category: 'preference' })
    ).record;
    const team = (
      await memories.saveMemory(teamOwner('rt'), 'Reports for the team go to the finance folder.', { by: 'user' })
    ).record;
    await memories.saveMemory(a.id, 'The cat is called Miso.', { by: 'user' });
    const chat = chats.create(a.id, 'New chat');

    const first = await send(a.id, chat.id, 'Please write the weekly sales report for the team');
    expect(first.text).toMatch(/^<recalled-memories>\nNotes saved from earlier chats/);
    expect(first.text).toContain('The user wants every report as a table.');
    expect(first.text).toContain('Reports for the team go to the finance folder.');
    expect(first.text).not.toContain('Miso');
    expect(first.text.endsWith('Please write the weekly sales report for the team')).toBe(true);
    expect(first.systemPrompt).not.toContain('recalled-memories');
    expect(first.systemPrompt).not.toContain('every report as a table');
    const item = lastUser(a.id, chat.id);
    expect(item.text).toBe('Please write the weekly sales report for the team');
    expect(item.recalled?.map((m) => m.id).sort()).toEqual([mine.id, team.id].sort());
    expect(records.readRecords(a.id).find((r) => r.id === mine.id)?.recalls).toBe(1);

    // the same session already has them
    const second = await send(a.id, chat.id, 'And the monthly sales report as well, please');
    expect(second.text).not.toContain('recalled-memories');
    expect(lastUser(a.id, chat.id).recalled).toBeUndefined();

    // a session that starts over gets them again
    const c = chats.get(a.id, chat.id)!;
    chats.save({ ...c, reseed: true, sessionId: null });
    const third = await send(a.id, chat.id, 'Write the weekly sales report again');
    expect(third.text).toContain('every report as a table');
  });

  it('adds nothing when vector memory is off for the agent or the project', async () => {
    const a = newAgent({ name: 'Quiet', engine: 'codex' });
    await memories.saveMemory(a.id, 'The user wants every report as a table.', { by: 'user' });
    const { agents } = await import('../../server/store.ts');
    agents.save({ ...agents.get(a.id)!, vectorMemory: 'off' });
    const chat = chats.create(a.id, 'New chat');
    expect((await send(a.id, chat.id, 'Write the weekly report as you like it')).text).not.toContain('recalled');
    agents.save({ ...agents.get(a.id)!, vectorMemory: 'auto' });
    await memories.setProjectMemory(false);
    const other = chats.create(a.id, 'New chat');
    expect((await send(a.id, other.id, 'Write the weekly report as you like it')).text).not.toContain('recalled');
    await memories.setProjectMemory(true);
  });
});

describe("the Brain's recall", () => {
  it('searches with the user’s message, not the project snapshot in front of it', async () => {
    const { userPart } = await import('../../server/memories/recall.ts');
    const turn =
      'SNAPSHOT (a summary)\nAgents: lots of words about reports\n\nUSER (Telegram: Ann):\nWhere is the user based?';
    expect(userPart('brain', turn)).toBe('Where is the user based?');
    expect(userPart('agent1', turn)).toBe(turn);
  });
});
