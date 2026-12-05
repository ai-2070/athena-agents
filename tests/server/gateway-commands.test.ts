// Gateway commands and what needs you, with a fake Telegram (fetch stubbed): /new and /resume move a chat to another
// conversation of the same Brain, team or agent (the app's or a gateway's, in the gateway's project), only people on
// the user list may resume or decide, and permission requests and questions go to the chat the work came from (else the
// home chat) with a code that /allow, /deny and /answer take. The Brain/team/agent run is a stand-in.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { activeProject, chats, questions, setGatewaySecrets, workflows } from '../../server/store.ts';
import { newAgent } from '../../server/library.ts';
import { addBrainNote } from '../../server/overseer.ts';
import { requestApproval } from '../../server/approvals.ts';
import { addQuestion } from '../../server/questions.ts';
import { admitExecution } from '../../server/execution.ts';
import { privateAgentChat } from '../../server/private-conversations.ts';
import { BRAIN_ID } from '../../server/brainmcp.ts';
import {
  conversationOf,
  getChat,
  instances,
  listChats,
  listMessages,
  rememberChat,
  saveInstance,
  setEnabled,
  setSession,
} from '../../server/gateways/store.ts';
import { gateways } from '../../server/gateways/supervisor.ts';
import { parseCommand, resumeCommand, runCommand } from '../../server/gateways/commands.ts';
import { decideByCode, needText, readSent, sendNeeds } from '../../server/gateways/needs.ts';
import { currentConversation, findResumable, resumables } from '../../server/gateways/sessions.ts';
import type { GatewayInstance, Team } from '../../shared/types.ts';
import type { GatewayRunInput } from '../../server/gateways/run.ts';

const runs = vi.hoisted(() => ({ inputs: [] as GatewayRunInput[], wait: 0, active: 0, most: 0 }));
vi.mock('../../server/gateways/run.ts', () => ({
  runGatewayMessage: async (input: GatewayRunInput) => {
    runs.inputs.push(input);
    runs.most = Math.max(runs.most, ++runs.active);
    if (runs.wait) await new Promise((r) => setTimeout(r, runs.wait));
    runs.active--;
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

/** A run of the agent going on in this agent chat, as a gateway message starts one. */
let runN = 0;
function runningIn(agentId: string, chatId: string): string {
  const id = `run-from-phone-${++runN}`;
  admitExecution({
    id,
    projectId: activeProject().id,
    agentId,
    chatId,
    engine: 'eve',
    ownerChatId: chatId,
    ownerAgentId: agentId,
    parentRunId: null,
    depth: 0,
    text: 'Do it',
    from: null,
    attachments: [],
    startedAt: Date.now(),
    status: 'running',
  });
  return id;
}

beforeEach(() => {
  calls = [];
  updates = [];
  runs.inputs = [];
  runs.wait = 0;
  runs.active = 0;
  runs.most = 0;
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
    // (one tap in Telegram: the ID joined on with _)
    expect(parseCommand('/resume_1a2b3c4d')).toEqual({ name: 'resume', arg: '1a2b3c4d' });
    expect(parseCommand('!resume_1a2b3c4d')).toEqual({ name: 'resume', arg: '1a2b3c4d' });
    expect(parseCommand('/resume_1a2b3c4d and more')).toBeNull();
    expect(parseCommand('/allow_4f2a')).toBeNull();
    expect(resumeCommand('/', 'c-mo3k1a2b3c4d')).toBe('/resume_1a2b3c4d');
    expect(resumeCommand('!', 'c-mo3k1a2b3c4d')).toBe('!resume_1a2b3c4d');
    // (an ID that can't be joined on goes after a space)
    expect(resumeCommand('/', 'gw-x-1a2b-3c4')).toBe('/resume 1a2b-3c4');
    expect(parseCommand('/allow 4f2a  fine by me')).toEqual({ name: 'allow', arg: '4f2a  fine by me' });
    expect(parseCommand('/start from-the-link')).toEqual({ name: 'start', arg: 'from-the-link' });
    expect(parseCommand('/compact')).toBeNull();
    expect(parseCommand('please /resume')).toBeNull();
    // (words after one that takes none: a message, not lost to the command)
    expect(parseCommand('/new idea for the landing page')).toBeNull();
    expect(parseCommand('!help me with the invoice')).toBeNull();
    // (Telegram takes this bot's name out; a command for another bot isn't ours)
    expect(parseCommand('/help@other_bot')).toBeNull();
  });

  it('answers /help@this_bot in Telegram, and a message that only starts like a command goes to who answers', async () => {
    setEnabled(instance.id, true);
    gateways.start();
    say('/help@athena_bot');
    await until(answered(1));
    expect(texts()[0]).toContain('This chat talks with Brain. Commands:');
    say('/new idea for the landing page');
    await until(answered(2));
    expect(runs.inputs.map((i) => i.text)).toEqual(['/new idea for the landing page']);
  });

  it('says why a command failed', async () => {
    const member = newAgent({ name: 'Crew member', engine: 'eve', toolGroups: [] });
    const team = workflows.save({
      name: 'Crew',
      members: [member.id],
      lead: member.id,
      steps: [],
      access: { toolGroups: [], mcpServers: [] },
      skills: [],
    } as Partial<Team>);
    change({ target: { kind: 'team', id: team.id } });
    setEnabled(instance.id, true);
    say('/new');
    say('/status');
    gateways.start();
    await until(answered(2));
    expect(texts()[0]).toContain('Started a new conversation');
    expect(texts()[1]).toContain('“New conversation”');
    // (the team is gone from under it: /resume can't list, and says so instead of nothing)
    workflows.remove(team.id);
    say('/resume');
    await until(() => texts().length === 3);
    expect(texts()[2]).toMatch(/^That didn't work: /);
    expect(listMessages(instance.id).find((m) => m.text === '/resume')?.status).toBe('failed');
  });

  it('decides before it lists what still waits, when both come at once', async () => {
    knowChat();
    change({ needsYou: true, homeChat: '42' });
    setEnabled(instance.id, true);
    gateways.start();
    addQuestion({ question: 'Which title?', choices: ['Short', 'Long'] });
    await until(() => texts().some((t) => t.includes('asks: Which title?')));
    const code = /\/answer (\w+)/.exec(texts().find((t) => t.includes('asks: Which title?'))!)![1];
    say(`/answer ${code} 1`);
    say('/needs');
    await until(() => texts().some((t) => t.startsWith('Sent your answer')) && texts().length >= 3);
    await until(() => listMessages(instance.id).filter((m) => m.status === 'done').length >= 2);
    expect(texts().at(-1)).toBe('Nothing waits for you.');
  });

  it('runs one message at a time in a conversation two chats talk in', async () => {
    knowChat('42', 'Ann');
    knowChat('43', 'Bob');
    change({ users: ['42', '43'] });
    setSession(instance.id, '43', { kind: 'private', conversationId: conversationOf(instance.id, '42') });
    runs.wait = 150;
    setEnabled(instance.id, true);
    say('From Ann', 42);
    say('From Bob', 43);
    gateways.start();
    await until(answered(2));
    expect(runs.inputs).toHaveLength(2);
    expect(runs.most).toBe(1);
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
    // one block each, with a command that goes on in it (one tap in Telegram)
    expect(texts()[0]).toMatch(
      /^Conversations with Writer, newest first:\n\n1\. “Plan the launch”\nAthena · just now\n/,
    );
    expect(texts()[0]).toContain(`\n/resume_${mine.id.slice(-8)}\n`);
    expect(texts()[0].endsWith('Send one of the /resume commands to go on in that conversation.')).toBe(true);
    expect(texts()[0]).not.toContain('Team: Crew');
    say(`/resume_${mine.id.slice(-8)}`);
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

describe('where chats talk, kept', () => {
  it('lets go of a home chat it no longer has, instead of refusing every change', () => {
    knowChat();
    change({ needsYou: true, homeChat: '42' });
    // (as if the chat dropped out of the ones it keeps)
    instance = instances.save({ ...instance, homeChat: 'gone' });
    expect(saveInstance({ ...instance, users: ['42', '43'] }, instance.id)).toMatchObject({
      users: ['42', '43'],
      homeChat: null,
    });
    // (choosing one it doesn't know is still refused)
    expect(() => change({ homeChat: 'never' })).toThrow('Choose a chat the bot has talked in');
  });

  it('keeps the home chat and chats moved by /new or /resume when many others talk', () => {
    knowChat('home', 'Home');
    knowChat('moved', 'Moved');
    setSession(instance.id, 'moved', { kind: 'app' });
    change({ needsYou: true, homeChat: 'home' });
    for (let i = 0; i < 120; i++)
      rememberChat({
        key: `c${i}`,
        instanceId: instance.id,
        chatId: `c${i}`,
        title: 'Thread',
        lastAt: Date.now() + i + 1,
      });
    const kept = listChats(instance.id);
    expect(kept.find((c) => c.key === 'home')).toBeTruthy();
    expect(kept.find((c) => c.key === 'moved')?.session).toEqual({ kind: 'app' });
    expect(kept.filter((c) => c.key.startsWith('c'))).toHaveLength(100);
  });

  it('starts every chat over when who answers changes', () => {
    knowChat();
    setSession(instance.id, '42', { kind: 'app' });
    change({ name: 'Phone 2' });
    expect(listChats(instance.id)[0].session).toEqual({ kind: 'app' });
    const agent = newAgent({ name: 'Writer', engine: 'eve', toolGroups: [] });
    change({ target: { kind: 'agent', id: agent.id } });
    expect(listChats(instance.id)[0].session).toBeUndefined();
  });

  it('gives the ID /resume takes only once something was said in the conversation', async () => {
    knowChat();
    const ctx = { instance, chat: getChat(instance.id, '42'), sender: { id: '42', name: 'Ann' } };
    const empty = await runCommand(ctx, { name: 'status', arg: '' });
    expect(empty).toContain('“New conversation”');
    expect(empty).not.toContain('ID:');
    const own = conversationOf(instance.id, '42');
    addBrainNote(activeProject().id, 'Noted.', [], own);
    expect(await runCommand(ctx, { name: 'status', arg: '' })).toContain(`ID: ${own.slice(-8)}.`);
  });

  it("names the Brain's open chat in Athena while nothing was said in it yet", async () => {
    knowChat();
    setSession(instance.id, '42', { kind: 'app' });
    const chat = getChat(instance.id, '42');
    expect(currentConversation(instance, chat)).toMatchObject({ id: '', title: 'A new conversation', where: 'Athena' });
    const ctx = { instance, chat, sender: { id: '42', name: 'Ann' } };
    const status = await runCommand(ctx, { name: 'status', arg: '' });
    expect(status).toContain('“A new conversation” (Athena)');
    expect(status).not.toContain('gone');
  });
});

describe('what needs you', () => {
  it('sends a permission request to the home chat, and /allow with its code allows it', async () => {
    knowChat();
    // (the home chat isn't the one that talked last)
    rememberChat({ key: '43', instanceId: instance.id, chatId: '43', title: 'Team room', lastAt: Date.now() - 60_000 });
    change({ needsYou: true, homeChat: '43' });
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
    expect(calls.filter((c) => String(c.body.text).startsWith('Needs you')).map((c) => c.body.chat_id)).toEqual(['43']);
    // (a setting is asked each time: no /always, and one typed anyway decides nothing)
    expect(notice).not.toContain('/always');
    const code = /\/allow (\w+)/.exec(notice)![1];
    say(`/always ${code}`);
    await until(() => texts().some((t) => t.startsWith(`${code} can't be always allowed`)));
    expect(Object.values(readSent(instance.id)).map((s) => s.code)).toContain(code);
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
    const runId = runningIn(agent.id, chat.id);
    setEnabled(instance.id, true);
    gateways.start();
    const decision = requestApproval({
      kind: 'tool',
      title: 'Writer wants to use shell_run',
      detail: 'rm -rf build',
      agentId: agent.id,
      agentName: 'Writer',
      data: { runId },
    });
    await until(() => texts().some((t) => t.startsWith('Needs you: Writer wants to use shell_run')));
    const notice = texts().find((t) => t.startsWith('Needs you'))!;
    expect(calls.find((c) => c.body.text === notice)?.body.chat_id).toBe('42');
    const code = /\/always (\w+)/.exec(notice)![1];
    say(`/deny ${code} not now`);
    await expect(decision).resolves.toMatchObject({ approved: false, message: 'not now' });
  });

  it("sends what the Brain asks in a gateway chat's conversation to that chat", async () => {
    knowChat();
    change({ needsYou: true });
    // (the Brain's turn runs in its engine chat for the gateway chat's conversation; its requests carry the run)
    const engine = chats.create(BRAIN_ID, 'The Brain', null, conversationOf(instance.id, '42'));
    const runId = runningIn(BRAIN_ID, engine.id);
    setEnabled(instance.id, true);
    gateways.start();
    const decision = requestApproval({
      kind: 'tool',
      title: 'The Brain wants to use composio__GMAIL_SEND_EMAIL',
      agentId: BRAIN_ID,
      agentName: 'The Brain',
      data: { runId },
    });
    await until(() => texts().some((t) => t.startsWith('Needs you: The Brain wants')));
    const notice = texts().find((t) => t.startsWith('Needs you'))!;
    expect(calls.find((c) => c.body.text === notice)?.body.chat_id).toBe('42');
    say(`/deny ${/\/deny (\w+)/.exec(notice)![1]}`);
    await expect(decision).resolves.toMatchObject({ approved: false });
  });

  it("shows a workflow checkpoint's instructions and what it goes on with", () => {
    const item = (editable: unknown, detail: string) => ({
      key: 'a:w',
      kind: 'approval' as const,
      id: 'w',
      projectId: activeProject().id,
      title: 'Weekly post: check it',
      approval: {
        id: 'w',
        kind: 'workflow',
        title: 'Weekly post: check it',
        detail,
        agentId: null,
        agentName: '',
        editable,
        data: {},
        createdAt: 0,
      },
      routes: [],
    });
    const text = needText(item({ title: 'Launch', words: 120 }, 'Check the tone.'), 'ab12');
    expect(text).toContain('Check the tone.');
    expect(text).toContain('What it goes on with:\n{\n  "title": "Launch"');
    expect(text).not.toContain('[object Object]');
    expect(text).toContain('Reply /allow ab12 or /deny ab12');
    // (the default message is what it goes on with: said once)
    const same = needText(item('The draft', 'The draft'), 'ab12');
    expect(same.split('The draft')).toHaveLength(2);
    expect(same).not.toContain('What it goes on with');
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

  it('keeps a code working after the chat it went to moves on with /new', async () => {
    const agent = newAgent({ name: 'Writer', engine: 'eve', toolGroups: [] });
    knowChat();
    change({ target: { kind: 'agent', id: agent.id }, needsYou: true });
    const runId = runningIn(agent.id, privateAgentChat(conversationOf(instance.id, '42'), agent.id).id);
    setEnabled(instance.id, true);
    gateways.start();
    const decision = requestApproval({
      kind: 'tool',
      title: 'Writer wants to use shell_run',
      agentId: agent.id,
      data: { runId },
    });
    await until(() => texts().some((t) => t.startsWith('Needs you')));
    const code = /\/deny (\w+)/.exec(texts().find((t) => t.startsWith('Needs you'))!)![1];
    // (the chat talks elsewhere now, and there is no home chat: the request goes nowhere new, but its code stays)
    say('/new');
    await until(answered(1));
    await new Promise((r) => setTimeout(r, 500));
    expect(Object.values(readSent(instance.id)).map((s) => s.code)).toContain(code);
    say(`/deny ${code}`);
    await expect(decision).resolves.toMatchObject({ approved: false });
  });

  it('writes the commands for Slack with !, in the message and in the answers', async () => {
    const slack = saveInstance({
      platform: 'slack',
      name: 'Work',
      projectId: activeProject().id,
      target: { kind: 'brain' },
      users: ['U1'],
      channels: [],
    });
    const text = needText(
      {
        key: 'a:x',
        kind: 'approval',
        id: 'x',
        projectId: activeProject().id,
        title: 'Run the tests',
        approval: {
          id: 'x',
          kind: 'tool',
          title: 'Run the tests',
          detail: '',
          agentId: null,
          agentName: '',
          editable: null,
          data: {},
          createdAt: 0,
        },
        routes: [],
      },
      'ab12',
      '!',
    );
    expect(text).toContain('Reply !allow ab12, !always ab12 or !deny ab12');
    expect(text).not.toContain('/allow');
    expect(await decideByCode(slack.id, 'zz99', 'allow', '', '!')).toContain('!needs shows what waits');
    const ctx = { instance: slack, chat: { key: 'D1', instanceId: slack.id, chatId: 'D1', title: 'Ann', lastAt: 0 } };
    expect(await runCommand({ ...ctx, sender: { id: 'U1', name: 'Ann' } }, { name: 'help', arg: '' })).toContain(
      '!resume ID',
    );
  });

  it("doesn't write back an item decided while it was being sent, and counts what couldn't be sent", async () => {
    const agent = newAgent({ name: 'Writer', engine: 'eve', toolGroups: [] });
    // (two chats of the bot talk in one conversation: the request goes to both)
    knowChat('42', 'Ann');
    knowChat('43', 'Ann on the laptop');
    const shared = conversationOf(instance.id, '42');
    change({ target: { kind: 'agent', id: agent.id }, needsYou: true });
    setSession(instance.id, '43', { kind: 'private', conversationId: shared });
    setEnabled(instance.id, true);
    const runId = runningIn(agent.id, privateAgentChat(shared, agent.id).id);
    const decision = requestApproval({
      kind: 'tool',
      title: 'Writer wants to use shell_run',
      agentId: agent.id,
      data: { runId },
    });
    const sentTo: string[] = [];
    const { failed } = await sendNeeds(async (_i, chatKey) => {
      sentTo.push(chatKey);
      // (decided from the first chat while the second one is being sent to)
      if (sentTo.length === 2) {
        const code = Object.values(readSent(instance.id))[0].code;
        expect(await decideByCode(instance.id, code, 'deny', '')).toContain('Denied');
      }
    });
    expect(sentTo.sort()).toEqual(['42', '43']);
    expect(failed).toBe(0);
    await expect(decision).resolves.toMatchObject({ approved: false });
    expect(readSent(instance.id)).toEqual({});

    const next = requestApproval({ kind: 'tool', title: 'Again', agentId: agent.id, data: { runId } });
    const tried = await sendNeeds(async () => {
      throw new Error('offline');
    });
    expect(tried.failed).toBe(2);
    // (nothing went: tried again on the next pass)
    expect(Object.values(readSent(instance.id))[0].chats).toEqual([]);
    expect((await sendNeeds(async () => {})).failed).toBe(0);
    expect(Object.values(readSent(instance.id))[0].chats.sort()).toEqual(['42', '43']);
    const code = Object.values(readSent(instance.id))[0].code;
    await decideByCode(instance.id, code, 'allow', '');
    await next;
  });
});
