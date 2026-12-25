// An agent chat's versions and forks over oRPC (server/api/agents.ts): an edited message and an answer asked for again
// go as a new run after what came before, keep what was there as a version (the agent's memory starts over from what
// is left), the arrows show another version, a fork is a new chat with the messages up to a place (and its pictures),
// and each refuses what can't be done in plain words.
import fs from 'node:fs';
import http from 'node:http';
import type net from 'node:net';
import path from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { createORPCClient, asyncIteratorToUnproxiedDataStream } from '@orpc/client';
import type { RouterContractClient } from '@orpc/contract';
import { OpenAPILink } from '@orpc/openapi/fetch';
import { readUIMessageStream } from 'ai';
import { contract } from '../../shared/api/index.ts';
import { handleRpc } from '../../server/rpc.ts';
import * as engines from '../../server/engines/index.ts';
import * as terminals from '../../server/terminals.ts';
import { newAgent } from '../../server/library.ts';
import { chats, emit } from '../../server/store.ts';
import { copyToolImages, toolImagesDir } from '../../server/toolimages.ts';
import { dataPath } from '../../server/util.ts';
import type { Chat, ChatItem, UIStream } from '../../shared/types.ts';

let rpc: RouterContractClient<typeof contract>;
const server = http.createServer(async (req, res) => {
  if (!(await handleRpc(req, res, '/api'))) res.writeHead(404).end();
});
beforeAll(async () => {
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  rpc = createORPCClient(
    new OpenAPILink(contract, {
      origin: `http://127.0.0.1:${(server.address() as net.AddressInfo).port}`,
      url: '/api',
    }),
  );
});
afterAll(() => new Promise<void>((resolve) => server.close(() => resolve())));
afterEach(() => vi.restoreAllMocks());

const tick = (ms = 30) => new Promise((r) => setTimeout(r, ms));
const refused = (call: Promise<unknown>) =>
  call.then(
    () => null,
    (e: { response?: { status: number; body?: { error?: string } } }) => ({
      status: e.response?.status,
      error: e.response?.body?.error,
    }),
  );
async function drain(it: UIStream, chatId: string, runId: string): Promise<void> {
  const reading = (async () => {
    for await (const _ of readUIMessageStream({ stream: asyncIteratorToUnproxiedDataStream(it) })) {
      /* read to the end */
    }
  })();
  await tick();
  emit('run', { runId, agentId: 'a', chatId, event: { kind: 'done', text: '' } });
  await reading;
}
const said = (items: readonly ChatItem[]) => items.map((i) => ('text' in i ? i.text : i.type));

/** A chat with a conversation in it, and runs that write `answer` and save it (no engine needed). */
function setup(items: ChatItem[]) {
  const a = newAgent({ name: 'Scout' });
  const c = chats.create(a.id);
  chats.save({ ...c, items, sessionId: 'old-session', context: { tokens: 9, items: 2, at: 1 } });
  let answer = 'An answer.';
  const started = vi.spyOn(engines, 'startRun').mockImplementation((_agent, chat, text) => {
    chat.items.push({ type: 'user', text }, { type: 'assistant', text: answer });
    chats.save(chat);
    return { runId: 'r1', promise: Promise.resolve(answer), signal: new AbortController().signal };
  });
  vi.spyOn(engines, 'runActive').mockReturnValue(true);
  return { a, c, started, answerWith: (t: string) => (answer = t) };
}
const conversation: ChatItem[] = [
  { type: 'user', text: 'Name a color' },
  { type: 'assistant', text: 'Red.' },
  { type: 'user', text: 'Another one' },
  { type: 'assistant', text: 'Blue.' },
];

describe('an agent chat’s versions over oRPC', () => {
  it('an edit goes after the messages before it, keeps what was there as a version, and the memory starts over', async () => {
    const { a, c, started, answerWith } = setup(conversation);
    answerWith('Green.');
    await drain(await rpc.agents.chats.stream({ id: a.id, chatId: c.id, text: 'Name a fruit', edit: 2 }), c.id, 'r1');
    expect(started).toHaveBeenCalledTimes(1);
    const [, chat, text] = started.mock.calls[0];
    expect(text).toBe('Name a fruit');
    // (the agent hears the chat again from what is left: no session, no memory meter)
    expect(chat.sessionId).toBeNull();
    expect(chat.context).toBeUndefined();
    const got = await rpc.agents.chats.get({ id: a.id, chatId: c.id });
    expect(said(got.items)).toEqual(['Name a color', 'Red.', 'Name a fruit', 'Green.']);
    expect(got.versions).toEqual([{ at: 2, kind: 'edit', count: 2, current: 1 }]);
    // (the other versions stay on the server)
    expect('forks' in got).toBe(false);

    // the arrows: the version before, and back
    expect(await rpc.agents.chats.version({ id: a.id, chatId: c.id, at: 2, kind: 'edit', version: 0 })).toEqual({
      ok: true,
    });
    const back = chats.get(a.id, c.id)!;
    expect(said(back.items)).toEqual(['Name a color', 'Red.', 'Another one', 'Blue.']);
    expect(back.sessionId).toBeNull();
    await rpc.agents.chats.version({ id: a.id, chatId: c.id, at: 2, kind: 'edit', version: 1 });
    expect(said(chats.get(a.id, c.id)!.items)).toEqual(['Name a color', 'Red.', 'Name a fruit', 'Green.']);
  });

  it('Regenerate sends your message again as it was (whatever the page sent), and keeps the answer as a version', async () => {
    const { a, c, started, answerWith } = setup(conversation);
    answerWith('Purple.');
    await drain(await rpc.agents.chats.stream({ id: a.id, chatId: c.id, text: '', regenerate: 2 }), c.id, 'r1');
    expect(started.mock.calls[0][2]).toBe('Another one');
    const got = await rpc.agents.chats.get({ id: a.id, chatId: c.id });
    expect(said(got.items)).toEqual(['Name a color', 'Red.', 'Another one', 'Purple.']);
    expect(got.versions).toEqual([{ at: 3, kind: 'answer', count: 2, current: 1 }]);
    await rpc.agents.chats.version({ id: a.id, chatId: c.id, at: 3, kind: 'answer', version: 0 });
    expect(said(chats.get(a.id, c.id)!.items)).toEqual(['Name a color', 'Red.', 'Another one', 'Blue.']);
  });

  it('after Clear memory, the message asked again starts the memory over (the Clear memory stays with the old answer)', async () => {
    const { a, c, started } = setup([...conversation, { type: 'meta', text: 'Memory cleared', reset: true }]);
    await drain(await rpc.agents.chats.stream({ id: a.id, chatId: c.id, text: '', regenerate: 2 }), c.id, 'r1');
    expect(started.mock.calls[0][3]).toMatchObject({ fresh: true });
    // something said after the Clear memory: an edit before it goes back to before it
    const second = setup([
      ...conversation,
      { type: 'meta', text: 'Memory cleared', reset: true },
      { type: 'user', text: 'Hi again' },
      { type: 'assistant', text: 'Hello.' },
    ]);
    await drain(
      await rpc.agents.chats.stream({ id: second.a.id, chatId: second.c.id, text: 'Name a shape', edit: 2 }),
      second.c.id,
      'r1',
    );
    expect(second.started.mock.lastCall?.[3]?.fresh).toBeUndefined();
  });

  it('keeps what a terminal handed back, and refuses when a run started while the terminal ended', async () => {
    const { a, c, started } = setup(conversation);
    const going = vi.spyOn(engines, 'chatRunId').mockReturnValue(null);
    vi.spyOn(engines, 'handBack').mockImplementation((chat) => {
      chat.items.push({ type: 'user', text: 'Said in the terminal' }, { type: 'assistant', text: 'Heard.' });
      // (a /loop turn starts while the terminal ends)
      return tick().then(() => void going.mockReturnValue('r-loop'));
    });
    expect(await refused(rpc.agents.chats.stream({ id: a.id, chatId: c.id, text: 'x', edit: 0 }))).toEqual({
      status: 409,
      error: 'Scout started working in this chat. Stop it or wait until it is done, then try again.',
    });
    expect(started).not.toHaveBeenCalled();
    const kept = chats.get(a.id, c.id)!;
    expect(said(kept.items)).toEqual([...said(conversation), 'Said in the terminal', 'Heard.']);
    expect(kept.forks).toBeUndefined();
  });

  it('a rename answers without the other versions, and won’t name a chat like a team chat', async () => {
    const { a, c } = setup(conversation);
    await drain(await rpc.agents.chats.stream({ id: a.id, chatId: c.id, text: 'Name a fruit', edit: 2 }), c.id, 'r1');
    const renamed = await rpc.agents.chats.change({ id: a.id, chatId: c.id, title: 'Fruit' });
    expect(renamed.title).toBe('Fruit');
    expect('forks' in renamed).toBe(false);
    expect(chats.get(a.id, c.id)!.forks).toHaveLength(1);
    // (the agent's chats list leaves out chats named like a team chat)
    expect(await refused(rpc.agents.chats.change({ id: a.id, chatId: c.id, title: 'Team: planning' }))).toEqual({
      status: 400,
      error: 'Names starting with “Team: ” are kept for team chats. Pick another name.',
    });
    expect(chats.get(a.id, c.id)!.title).toBe('Fruit');
  });

  it('refuses in plain words, and leaves the chat as it was', async () => {
    const { a, c, started } = setup(conversation);
    expect(await refused(rpc.agents.chats.stream({ id: a.id, chatId: c.id, text: 'x', edit: 1 }))).toEqual({
      status: 400,
      error: 'Only your own messages can be changed.',
    });
    expect(await refused(rpc.agents.chats.stream({ id: a.id, chatId: c.id, text: 'x', regenerate: 9 }))).toEqual({
      status: 400,
      error: 'Only the answer to one of your own messages can be asked for again.',
    });
    expect(await refused(rpc.agents.chats.stream({ id: a.id, chatId: c.id, text: ' ', edit: 0 }))).toEqual({
      status: 400,
      error: 'Type a message first.',
    });
    expect(
      await refused(rpc.agents.chats.version({ id: a.id, chatId: c.id, at: 0, kind: 'edit', version: 1 })),
    ).toEqual({ status: 400, error: 'That message has no other versions.' });
    vi.spyOn(engines, 'chatRunId').mockReturnValue('r-going');
    expect(await refused(rpc.agents.chats.stream({ id: a.id, chatId: c.id, text: 'x', edit: 0 }))).toEqual({
      status: 409,
      error: 'Scout is working in this chat. Stop it or wait until it is done, then try again.',
    });
    expect(started).not.toHaveBeenCalled();
    const kept = chats.get(a.id, c.id)!;
    expect(said(kept.items)).toEqual(said(conversation));
    expect(kept.sessionId).toBe('old-session');
    expect(kept.forks).toBeUndefined();
  });

  it('won’t change an agent’s part of a team chat', async () => {
    const a = newAgent({ name: 'Member' });
    const c = chats.create(a.id, 'Team: Writers', 'team-1');
    chats.save({ ...c, items: conversation });
    expect(await refused(rpc.agents.chats.stream({ id: a.id, chatId: c.id, text: 'x', edit: 0 }))).toEqual({
      status: 400,
      error: 'This is the agent’s part of a team chat. Change messages in the team chat instead.',
    });
  });
});

describe('forking an agent chat over oRPC', () => {
  it('makes a new chat with the messages up to a place, and copies the pictures its tool calls returned', async () => {
    const a = newAgent({ name: 'Painter' });
    const c = chats.create(a.id, 'Sketches');
    const dir = toolImagesDir(a.id, c.id);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'pic.png'), 'png bytes');
    // (a picture only a later message or another version shows doesn't go with the fork)
    fs.writeFileSync(path.join(dir, 'later.png'), 'png bytes');
    const link = `/api/file?path=${encodeURIComponent(path.join(dir, 'pic.png'))}`;
    const elsewhere = '/api/comfyui/view?filename=x.png';
    chats.save({
      ...c,
      sessionId: 's1',
      items: [
        { type: 'user', text: 'Draw a cat' },
        { type: 'tool', id: 't1', name: 'draw', status: 'done', result: 'ok', images: [link, elsewhere] },
        { type: 'assistant', text: 'A cat.' },
        { type: 'user', text: 'Now a dog' },
        { type: 'assistant', text: 'A dog.' },
      ],
    });
    const made: Chat = await rpc.agents.chats.fork({ id: a.id, chatId: c.id, upto: 3 });
    expect(made.id).not.toBe(c.id);
    expect(made.title).toBe('Sketches (fork)');
    const saved = chats.get(a.id, made.id)!;
    expect(said(saved.items)).toEqual(['Draw a cat', 'tool', 'A cat.']);
    // (a new conversation: the agent hears these messages when it is next asked)
    expect(saved.sessionId).toBeNull();
    const images = (saved.items[1] as { images: string[] }).images;
    const copied = path.join(toolImagesDir(a.id, made.id), 'pic.png');
    expect(images).toEqual([`/api/file?path=${encodeURIComponent(copied)}`, elsewhere]);
    expect(fs.readFileSync(copied, 'utf8')).toBe('png bytes');
    expect(fs.readdirSync(toolImagesDir(a.id, made.id))).toEqual(['pic.png']);
    // the first chat is as it was, and deleting it leaves the fork's picture
    expect(chats.get(a.id, c.id)!.items).toHaveLength(5);
    chats.remove(a.id, c.id);
    expect(fs.existsSync(copied)).toBe(true);

    // the whole chat when no place is given
    const c2 = chats.create(a.id, 'Whole');
    chats.save({ ...c2, items: conversation });
    const all = await rpc.agents.chats.fork({ id: a.id, chatId: c2.id });
    expect(said(chats.get(a.id, all.id)!.items)).toEqual(said(conversation));
  });

  it('leaves out a turn still going, and refuses a chat with nothing said yet', async () => {
    const a = newAgent({ name: 'Busy' });
    const c = chats.create(a.id);
    vi.spyOn(engines, 'liveChat').mockReturnValue({
      ...c,
      items: [...conversation, { type: 'user', text: 'Working on it?' }, { type: 'assistant', text: 'Half an answ' }],
    });
    const made = await rpc.agents.chats.fork({ id: a.id, chatId: c.id });
    expect(said(chats.get(a.id, made.id)!.items)).toEqual(said(conversation));
    vi.restoreAllMocks();
    const empty = chats.create(a.id);
    expect(await refused(rpc.agents.chats.fork({ id: a.id, chatId: empty.id }))).toEqual({
      status: 400,
      error: 'There is nothing to fork yet. Send a message first.',
    });
  });

  it('copies what a terminal carrying on the chat said, and leaves the terminal going', async () => {
    const a = newAgent({ name: 'Typist' });
    const c = chats.create(a.id);
    chats.save({ ...c, items: conversation });
    const synced = vi.spyOn(terminals, 'syncChatTerminal').mockImplementation((agentId, chatId) => {
      const saved = chats.get(agentId, chatId)!;
      saved.items.push({ type: 'user', text: 'Said in the terminal' }, { type: 'assistant', text: 'Heard.' });
      chats.save(saved);
      return true;
    });
    const ended = vi.spyOn(engines, 'handBack');
    const made = await rpc.agents.chats.fork({ id: a.id, chatId: c.id });
    expect(synced).toHaveBeenCalledWith(a.id, c.id);
    expect(ended).not.toHaveBeenCalled();
    expect(said(chats.get(a.id, made.id)!.items)).toEqual([...said(conversation), 'Said in the terminal', 'Heard.']);
  });

  it('copies no picture through a linked folder, either way', () => {
    const a = newAgent({ name: 'Linker' });
    const kind = process.platform === 'win32' ? 'junction' : 'dir';
    const outside = (name: string) => {
      const dir = dataPath(`outside-${name}-${Math.random().toString(36).slice(2)}`);
      fs.mkdirSync(dir, { recursive: true });
      return dir;
    };
    const tool = (dir: string): ChatItem[] => [
      {
        type: 'tool',
        id: 't1',
        name: 'draw',
        status: 'done',
        result: 'ok',
        images: [`/api/file?path=${encodeURIComponent(path.join(dir, 'pic.png'))}`],
      },
    ];
    // the first chat's folder is a link out
    const away = outside('from');
    fs.writeFileSync(path.join(away, 'pic.png'), 'not the chat’s');
    const from = toolImagesDir(a.id, 'c-from');
    fs.mkdirSync(path.dirname(from), { recursive: true });
    fs.symlinkSync(away, from, kind);
    const linked = tool(from);
    expect(copyToolImages(a.id, 'c-from', 'c-to', linked)).toEqual(linked);
    expect(fs.existsSync(toolImagesDir(a.id, 'c-to'))).toBe(false);
    // the new chat's folder is a link out
    const real = toolImagesDir(a.id, 'c-real');
    fs.mkdirSync(real, { recursive: true });
    fs.writeFileSync(path.join(real, 'pic.png'), 'png bytes');
    const into = outside('to');
    fs.symlinkSync(into, toolImagesDir(a.id, 'c-into'), kind);
    const plain = tool(real);
    expect(copyToolImages(a.id, 'c-real', 'c-into', plain)).toEqual(plain);
    expect(fs.readdirSync(into)).toEqual([]);
  });

  it('never forks another agent’s chat, even one a run is writing', async () => {
    const mine = newAgent({ name: 'Mine' });
    const other = newAgent({ name: 'Other' });
    const theirs = chats.create(other.id);
    vi.spyOn(engines, 'liveChat').mockReturnValue({ ...theirs, items: conversation });
    expect(await refused(rpc.agents.chats.fork({ id: mine.id, chatId: theirs.id }))).toEqual({
      status: 404,
      error: 'That chat is unavailable.',
    });
    expect(await refused(rpc.agents.chats.change({ id: mine.id, chatId: theirs.id, title: 'Taken' }))).toEqual({
      status: 404,
      error: 'That chat is unavailable.',
    });
    expect(chats.list(mine.id)).toEqual([]);
  });
});
