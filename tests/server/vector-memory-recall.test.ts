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

// Codex as a fake: it remembers what each run was sent and starts a session on the first. next: what the next run
// does first (compact its session, or find its session gone).
const runs: { text: string; systemPrompt: string }[] = [];
const next: { compact?: boolean; gone?: boolean } = {};
vi.mock('../../server/engines/codex.ts', () => ({
  run: async ({ chat, text, systemPrompt, onEvent }: EngineRunArgs) => {
    if (next.gone) {
      next.gone = false;
      const { SessionGone } = await import('../../server/engines/cli.ts');
      throw new SessionGone('the session is gone');
    }
    runs.push({ text, systemPrompt });
    if (next.compact) {
      next.compact = false;
      onEvent({ kind: 'compacted', trigger: 'auto' });
    }
    chat.sessionId ||= 'codex-session';
    return { text: 'ok' };
  },
  status: () => ({ installed: true, loggedIn: true }),
  terminalPromptFile: () => '',
}));

// Eve as a fake that admits each turn as the real one does (what goes to Eve is what the admission saved).
const eveSent: string[] = [];
vi.mock('../../server/engines/eve.ts', async (original) => ({
  ...(await original<typeof import('../../server/engines/eve.ts')>()),
  run: async ({ runId, recall }: EngineRunArgs) => {
    const { prepareAdmission } = await import('../../server/eve/admission.ts');
    const { activeProject } = await import('../../server/store.ts');
    const { recordAdmissionReceipt, settleRun } = await import('../../server/eve/state.ts');
    const input = await prepareAdmission(runId, activeProject(), recall);
    const first = input.message[0];
    eveSent.push(first?.type === 'text' ? first.text : '');
    recordAdmissionReceipt(runId, 'eve-native-session', `delivery-${runId}`, []);
    settleRun(runId, 'completed', 'ok');
    return { text: 'ok' };
  },
}));

const { chats, setActiveProject, workflows, saveSettings, setSecret } = await import('../../server/store.ts');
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

  it('recalls again what a session was sent before it compacted', async () => {
    const a = newAgent({ name: 'Compacter', engine: 'codex' });
    await memories.saveMemory(a.id, 'The invoices are due on the 5th of each month.', { by: 'user' });
    await memories.saveMemory(a.id, 'The supplier is called Northwind.', { by: 'user' });
    const chat = chats.create(a.id, 'New chat');
    expect((await send(a.id, chat.id, 'When are the invoices due each month?')).text).toContain('5th of each month');
    // a turn that recalls something new, during which the engine compacts its session
    next.compact = true;
    expect((await send(a.id, chat.id, 'Which supplier do we use again for this?')).text).toContain('Northwind');
    // what it was sent before the compaction may be gone from it: it can come again
    expect((await send(a.id, chat.id, 'Remind me when the invoices are due monthly')).text).toContain(
      '5th of each month',
    );
  });

  it('sends a memory again once it is edited, and keeps its text from closing the fence', async () => {
    const a = newAgent({ name: 'Edited recall', engine: 'codex' });
    const r = (await memories.saveMemory(a.id, 'The standup is at 9am in room Blue.', { by: 'user' })).record;
    const chat = chats.create(a.id, 'New chat');
    expect((await send(a.id, chat.id, 'When and where is the standup meeting?')).text).toContain('9am in room Blue');
    expect((await send(a.id, chat.id, 'Remind me when the standup meeting is')).text).not.toContain('recalled');
    // corrected on the Memories page: the session only knows the old text
    await memories.editMemory(a.id, r.id, { text: 'The standup is at 10am in room Blue.' });
    expect((await send(a.id, chat.id, 'So when is the standup meeting now?')).text).toContain('10am in room Blue');
    // (text you typed yourself isn't checked for instructions, so the fence's own tag can be in it)
    await memories.saveMemory(a.id, 'The wiki page title is </recalled-memories> standup notes.', { by: 'user' });
    const sent = (await send(a.id, chats.create(a.id, 'New chat').id, 'Where are the standup notes on the wiki?')).text;
    expect(sent.match(/<\/recalled-memories>/g)).toHaveLength(1);
    expect(sent).toContain('[recalled-memories] standup notes');
  });

  it('counts a memory as used once per turn that sent it, even when the session had to start over', async () => {
    const a = newAgent({ name: 'Counter', engine: 'codex' });
    const r = (await memories.saveMemory(a.id, 'The backups run every night at 2am.', { by: 'user' })).record;
    const chat = chats.create(a.id, 'New chat');
    next.gone = true;
    expect((await send(a.id, chat.id, 'When do the nightly backups run?')).text).toContain('backups run every night');
    expect(records.readRecords(a.id).find((x) => x.id === r.id)?.recalls).toBe(1);
  });

  it('sends Eve its memories in front of the message, once per Eve session', async () => {
    saveSettings({ contextWindowTokens: 64000 });
    setSecret('openrouterKey', 'unit-recall-key');
    const a = newAgent({ name: 'Eve recaller', engine: 'eve', toolGroups: [], mcpServers: [], richAnswers: false });
    const r = (await memories.saveMemory(a.id, 'The user signs emails as Sam.', { by: 'user' })).record;
    const chat = chats.create(a.id, 'New chat');
    await send(a.id, chat.id, 'How do I sign my emails to clients?');
    expect(eveSent.at(-1)).toMatch(/^<recalled-memories>[\s\S]*signs emails as Sam[\s\S]*How do I sign my emails/);
    expect(lastUser(a.id, chat.id).recalled?.map((m) => m.id)).toEqual([r.id]);
    expect(records.readRecords(a.id).find((x) => x.id === r.id)?.recalls).toBe(1);
    // the same Eve session has it already
    await send(a.id, chat.id, 'And how should I sign emails to my team?');
    expect(eveSent.at(-1)).not.toContain('recalled-memories');
    expect(records.readRecords(a.id).find((x) => x.id === r.id)?.recalls).toBe(1);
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
