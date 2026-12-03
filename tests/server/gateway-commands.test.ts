// Gateway commands and what needs you, with a fake Telegram (fetch stubbed): /new and /resume move a chat to another
// conversation of the same Brain, team or agent (the app's or a gateway's, in the gateway's project), only people on
// the user list may resume or decide, and permission requests and questions go to the chat the work came from (else the
// home chat) with a code that /allow, /deny and /answer take. The Brain/team/agent run is a stand-in.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { activeProject, chats, questions, setGatewaySecrets } from '../../server/store.ts';
import { newAgent } from '../../server/library.ts';
import { addBrainNote } from '../../server/overseer.ts';
import { requestApproval } from '../../server/approvals.ts';
import { addQuestion } from '../../server/questions.ts';
import { admitExecution } from '../../server/execution.ts';
import { privateAgentChat } from '../../server/private-conversations.ts';
import {
  conversationOf,
  getChat,
  instances,
  listChats,
  listMessages,
  rememberChat,
  saveInstance,
  setEnabled,
} from '../../server/gateways/store.ts';
import { gateways } from '../../server/gateways/supervisor.ts';
import { parseCommand, runCommand } from '../../server/gateways/commands.ts';
import { findResumable, resumables } from '../../server/gateways/sessions.ts';
import type { GatewayInstance } from '../../shared/types.ts';
import type { GatewayRunInput } from '../../server/gateways/run.ts';

const runs = vi.hoisted(() => ({ inputs: [] as GatewayRunInput[] }));
vi.mock('../../server/gateways/run.ts', () => ({
  runGatewayMessage: async (input: GatewayRunInput) => {
    runs.inputs.push(input);
    return 'Hi back';
  },
}));

// ---------- a fake Telegram ----------
let calls: { method: string; body: Record<string, unknown> }[] = [];
let updates: unknown[] = [];
function telegram() {
  return vi.fn(async (input: string | URL, init?: RequestInit) => {
    const method = String(input).split('/').pop()!;
    const body = JSON.parse(String(init?.body || '{}')) as Record<string, unknown>;
    calls.push({ method, body });
    const ok = (result: unknown) => Response.json({ ok: true, result });
    if (method === 'getMe') return ok({ id: 999, username: 'athena_bot' });
    if (method === 'getUpdates') {
      if (updates.length) return ok(updates.splice(0));
      return new Promise<Response>((resolve, reject) => {
        const timer = setTimeout(() => resolve(ok([])), 100);
        init?.signal?.addEventListener('abort', () => {
          clearTimeout(timer);
          reject(new Error('aborted'));
        });
      });
    }
    return ok({});
  });
}
let nextUpdate = 1;
const say = (text: string, from = 42) => {
  const id = nextUpdate++;
  updates.push({
    update_id: id,
    message: {
      message_id: id * 10,
      from: { id: from, is_bot: false, first_name: 'Ann' },
      chat: { id: from, type: 'private' },
      text,
    },
  });
};
const texts = () => calls.filter((c) => c.method === 'sendMessage').map((c) => String(c.body.text));
async function until(check: () => boolean, ms = 5000) {
  const end = Date.now() + ms;
  while (!check()) {
    if (Date.now() > end) throw new Error('timed out');
    await new Promise((r) => setTimeout(r, 20));
  }
}
const answered = (n: number) => () => listMessages(instance.id).filter((m) => m.status === 'done').length >= n;

let instance: GatewayInstance;
const change = (over: Partial<GatewayInstance>) => (instance = saveInstance({ ...instance, ...over }, instance.id));
const knowChat = (key = '42', title = 'Ann') =>
  rememberChat({ key, instanceId: instance.id, chatId: key, title, lastAt: Date.now() });

beforeEach(() => {
  calls = [];
  updates = [];
  runs.inputs = [];
  vi.stubGlobal('fetch', telegram());
  instance = saveInstance({
    platform: 'telegram',
    name: 'Phone',
    projectId: activeProject().id,
    target: { kind: 'brain' },
    users: ['42'],
    channels: [],
  });
  setGatewaySecrets(instance.id, { botToken: 'TOKEN' });
});
afterEach(async () => {
  await gateways.stop();
  for (const i of instances.list()) instances.remove(i.id);
  vi.unstubAllGlobals();
});

describe('reading commands', () => {
  it('takes /word, !word (Slack) and /word@bot, and leaves anything else to the agents', () => {
    expect(parseCommand('/resume 1a2b3c4d')).toEqual({ name: 'resume', arg: '1a2b3c4d' });
    expect(parseCommand('!resume')).toEqual({ name: 'resume', arg: '' });
    expect(parseCommand('/allow@athena_bot 4f2a  fine by me')).toEqual({ name: 'allow', arg: '4f2a  fine by me' });
    expect(parseCommand('/compact')).toBeNull();
    expect(parseCommand('please /resume')).toBeNull();
  });
});

describe('/new and /resume', () => {
  it('/new starts a new conversation without asking anyone, and the next message goes there', async () => {
    setEnabled(instance.id, true);
    gateways.start();
    say('Hello');
    await until(answered(1));
    say('/new');
    await until(answered(2));
    expect(texts()[1]).toContain('Started a new conversation with Brain.');
    expect(runs.inputs).toHaveLength(1);
    say('Again');
    await until(answered(3));
    expect(runs.inputs[0].session).toEqual({ kind: 'private', conversationId: conversationOf(instance.id, '42') });
    const fresh = runs.inputs[1].session;
    expect(fresh?.kind).toBe('private');
    expect(fresh).not.toEqual(runs.inputs[0].session);
    // (a command is kept with the messages, marked as one)
    expect(listMessages(instance.id).find((m) => m.text === '/new')).toMatchObject({ command: true, status: 'done' });
  });

  it("lists the agent's chats from the app and the gateways, and goes on in one by the end of its id", async () => {
    const agent = newAgent({ name: 'Writer', engine: 'eve', toolGroups: [] });
    const mine = chats.create(agent.id, 'Plan the launch');
    mine.items.push({ type: 'user', text: 'Plan it', ts: Date.now() });
    chats.save(mine);
    // (a member's session for a team, and an empty chat, aren't offered)
    const session = chats.create(agent.id, 'Team: Crew', 'team-1');
    session.items.push({ type: 'user', text: 'x' });
    chats.save(session);
    chats.create(agent.id, 'Empty');
    change({ target: { kind: 'agent', id: agent.id } });
    setEnabled(instance.id, true);
    gateways.start();
    say('/resume');
    await until(answered(1));
    expect(texts()[0]).toContain(`${mine.id.slice(-8)} · Plan the launch · Athena`);
    expect(texts()[0]).not.toContain('Team: Crew');
    say(`/resume ${mine.id.slice(-8)}`);
    await until(answered(2));
    expect(texts()[1]).toContain('Going on in “Plan the launch” (Athena, 1 message).');
    say('Go on');
    await until(answered(3));
    expect(runs.inputs.at(-1)?.session).toEqual({ kind: 'chat', chatId: mine.id });
    expect(gateways.chatListing(instance.id)[0].conversation).toMatchObject({
      id: mine.id,
      title: 'Plan the launch',
      open: { agentId: agent.id, chatId: mine.id },
    });
  });

  it("takes up another gateway chat's conversation with the same Brain, and only for people on the list", async () => {
    const other = saveInstance({
      platform: 'telegram',
      name: 'Laptop',
      projectId: activeProject().id,
      target: { kind: 'brain' },
      users: ['7'],
      channels: [],
    });
    rememberChat({ key: '7', instanceId: other.id, chatId: '7', title: 'Bob', lastAt: Date.now() });
    const theirs = conversationOf(other.id, '7');
    addBrainNote(activeProject().id, 'Noted.', [], theirs);
    knowChat();
    const list = resumables(instance);
    expect(list.find((r) => r.id === theirs)).toMatchObject({ where: 'Laptop · Bob' });
    expect(findResumable(list, theirs.slice(-8))).toMatchObject({ id: theirs });
    expect(findResumable(list, 'abc')).toBeNull();

    const ctx = { instance, chat: getChat(instance.id, '42'), sender: { id: '42', name: 'Ann' } };
    expect(await runCommand(ctx, { name: 'resume', arg: theirs.slice(-8) })).toContain('Going on in');
    expect(listChats(instance.id)[0].session).toEqual({ kind: 'private', conversationId: theirs });
    // (where it talks stays as a new message from the chat is noted)
    knowChat();
    expect(listChats(instance.id)[0].session).toEqual({ kind: 'private', conversationId: theirs });

    const stranger = { ...ctx, sender: { id: '9', name: 'Eve' } };
    expect(await runCommand(stranger, { name: 'resume', arg: '' })).toContain("Only people on this bot's user list");
    expect(await runCommand(stranger, { name: 'allow', arg: 'abcd' })).toContain("Only people on this bot's user list");
    expect(await runCommand(stranger, { name: 'status', arg: '' })).toContain('This chat talks with Brain');
  });
});

describe('what needs you', () => {
  it('sends a permission request to the home chat, and /allow with its code allows it', async () => {
    knowChat();
    change({ needsYou: true, homeChat: '42' });
    setEnabled(instance.id, true);
    gateways.start();
    const decision = requestApproval({
      kind: 'setting',
      title: 'Turn on the voxel look',
      detail: 'It changes the Station.',
      data: {},
    });
    await until(() => texts().some((t) => t.startsWith('Needs you: Turn on the voxel look')));
    const notice = texts().find((t) => t.startsWith('Needs you'))!;
    expect(notice).toContain('It changes the Station.');
    // (a setting is asked each time: no /always)
    expect(notice).not.toContain('/always');
    const code = /\/allow (\w+)/.exec(notice)![1];
    say(`/allow ${code}`);
    await expect(decision).resolves.toMatchObject({ approved: true });
    await until(() => texts().includes('Allowed: Turn on the voxel look'));
    say(`/allow ${code}`);
    await until(() => texts().some((t) => t.startsWith(`Nothing waits under ${code}`)));
    expect(texts().filter((t) => t.startsWith('Needs you'))).toHaveLength(1);
  });

  it("sends an agent's question with its choices, and /answer takes a choice's number", async () => {
    knowChat();
    change({ needsYou: true, homeChat: '42' });
    setEnabled(instance.id, true);
    gateways.start();
    const q = addQuestion({ question: 'Which title?', choices: ['Short', 'Long'] });
    await until(() => texts().some((t) => t.includes('asks: Which title?')));
    const notice = texts().find((t) => t.includes('asks: Which title?'))!;
    expect(notice).toContain('1. Short\n2. Long');
    const code = /\/answer (\w+)/.exec(notice)![1];
    say(`/answer ${code} 2`);
    await until(() => questions.get(q.id)?.status === 'answered');
    expect(questions.get(q.id)?.choice).toBe('Long');
  });

  it('sends what a run started from a gateway chat asks to that chat, with no home chat', async () => {
    const agent = newAgent({ name: 'Writer', engine: 'eve', toolGroups: [] });
    knowChat();
    change({ target: { kind: 'agent', id: agent.id }, needsYou: true });
    const chat = privateAgentChat(conversationOf(instance.id, '42'), agent.id);
    admitExecution({
      id: 'run-from-phone',
      projectId: activeProject().id,
      agentId: agent.id,
      chatId: chat.id,
      engine: agent.engine,
      ownerChatId: chat.id,
      ownerAgentId: agent.id,
      parentRunId: null,
      depth: 0,
      text: 'Do it',
      from: null,
      attachments: [],
      startedAt: Date.now(),
      status: 'running',
    });
    setEnabled(instance.id, true);
    gateways.start();
    const decision = requestApproval({
      kind: 'tool',
      title: 'Writer wants to use shell_run',
      detail: 'rm -rf build',
      agentId: agent.id,
      agentName: 'Writer',
      data: { runId: 'run-from-phone' },
    });
    await until(() => texts().some((t) => t.startsWith('Needs you: Writer wants to use shell_run')));
    const notice = texts().find((t) => t.startsWith('Needs you'))!;
    expect(calls.find((c) => c.body.text === notice)?.body.chat_id).toBe('42');
    const code = /\/always (\w+)/.exec(notice)![1];
    say(`/deny ${code} not now`);
    await expect(decision).resolves.toMatchObject({ approved: false, message: 'not now' });
  });

  it('sends nothing with it off', async () => {
    knowChat();
    change({ homeChat: '42' });
    setEnabled(instance.id, true);
    gateways.start();
    const decision = requestApproval({ kind: 'setting', title: 'Quietly', data: {}, timeoutMs: 400 });
    await expect(decision).resolves.toMatchObject({ timedOut: true });
    expect(texts()).toEqual([]);
  });
});
