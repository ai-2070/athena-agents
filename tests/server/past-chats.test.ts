// The Brain's and the teams' earlier chats (server/pastchats.ts): New chat keeps the open conversation with the others,
// opening one swaps the two (a team's agents keep their sessions for it), deleting one, the routes, and backups.
import fs from 'node:fs';
import http from 'node:http';
import type net from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { closeServer } from './wait.ts';
import { newAgent } from '../../server/library.ts';
import { activeProject, bus, chats, workflows } from '../../server/store.ts';
import { dataPath, writeJSON } from '../../server/util.ts';
import {
  addBrainNote,
  brainThreads,
  history,
  newBrainThread,
  openBrainThread,
  removeBrainThread,
  renameBrainThread,
} from '../../server/overseer.ts';
import {
  getThread,
  newTeamThread,
  openTeamThread,
  removeTeamThread,
  renameTeamThread,
  teamHistory,
  teamThreads,
} from '../../server/teams.ts';
import { PAST_KEEP, filePast, packPast, pastIds, readPast, threadTitle, unpackPast } from '../../server/pastchats.ts';
import { handleRpc } from '../../server/rpc.ts';
import type { BrainChatMessage, ServerEvent, Team, TeamMessage } from '../../shared/types.ts';

const pid = () => activeProject().id;
const brainSays = (messages: BrainChatMessage[]) =>
  writeJSON(dataPath('projects', pid(), 'brain-chat.json'), { messages });
const said = (text: string, ts: number): BrainChatMessage[] => [
  { role: 'user', text, ts },
  { role: 'brain', text: `About “${text}”.`, ts: ts + 1 },
];
const events = (type: string) => {
  const seen: ServerEvent[] = [];
  const on = (e: ServerEvent) => void (e.type === type && seen.push(e));
  bus.on('event', on);
  return { seen, off: () => void bus.off('event', on) };
};

describe('names', () => {
  it('names a chat by the start of the first thing you wrote', () => {
    expect(threadTitle('  Make me\n a  social media team ')).toBe('Make me a social media team');
    expect(threadTitle('')).toBe('New chat');
    const long = threadTitle('word '.repeat(40));
    expect(long.length).toBeLessThanOrEqual(60);
    expect(long.endsWith('…')).toBe(true);
  });
});

describe('the Brain chat', () => {
  it('keeps the open conversation when a new one starts, and swaps them back', () => {
    // (a chat saved before conversations had ids)
    brainSays(said('What is everyone working on?', 1000));
    const live = events('brain-chat');
    const fresh = newBrainThread();
    expect(history()).toEqual([]);
    const list = brainThreads();
    expect(list[0]).toMatchObject({ id: fresh.id, open: true, count: 0, title: 'New chat' });
    const old = list.find((t) => !t.open)!;
    expect(old).toMatchObject({ title: 'What is everyone working on?', count: 2, createdAt: 1000, updatedAt: 1001 });
    // (other tabs hear which conversation is open now)
    expect(live.seen.at(-1)).toMatchObject({ projectId: pid(), thread: fresh.id });

    // something said in the new one: it gets its own id, and opening the old one files it away
    addBrainNote(pid(), 'A note in the new chat.');
    expect(brainThreads()[0].id).toBe(fresh.id);
    openBrainThread(old.id);
    expect(history().map((m) => m.text)).toEqual([
      'What is everyone working on?',
      'About “What is everyone working on?”.',
    ]);
    const now = brainThreads();
    expect(now[0]).toMatchObject({ id: old.id, open: true });
    expect(now.find((t) => t.id === fresh.id)).toMatchObject({ open: false, count: 1 });
    expect(pastIds({ kind: 'brain' })).not.toContain(old.id);
    expect(live.seen.at(-1)).toMatchObject({ thread: old.id });
    live.off();
  });

  it('does not keep an empty chat, nor start another when the open one is empty', () => {
    const a = newBrainThread();
    const before = pastIds({ kind: 'brain' }).length;
    expect(newBrainThread()).toEqual(a);
    const past = brainThreads().find((t) => !t.open)!;
    openBrainThread(past.id);
    // (the empty one was dropped, not filed away)
    expect(pastIds({ kind: 'brain' })).toHaveLength(before - 1);
    expect(brainThreads().some((t) => t.id === a.id)).toBe(false);
  });

  it('deletes an earlier chat, and empties the open one', () => {
    brainSays(said('Keep this', 5000));
    newBrainThread();
    brainSays(said('And this', 6000));
    const gone = brainThreads().find((t) => t.title === 'Keep this')!;
    removeBrainThread(gone.id);
    expect(brainThreads().some((t) => t.id === gone.id)).toBe(false);
    expect(() => removeBrainThread(gone.id)).toThrow('That chat is no longer there.');
    const open = brainThreads()[0];
    removeBrainThread(open.id);
    expect(history()).toEqual([]);
  });

  it('refuses a chat that is not there, and ids that would leave its folder', () => {
    expect(() => openBrainThread('t-nothing')).toThrow('That chat is no longer there.');
    expect(() => openBrainThread('../../settings')).toThrow('That chat is no longer there.');
    expect(() => removeBrainThread('..\\..\\settings')).toThrow('That chat is no longer there.');
  });
});

describe('renaming', () => {
  it('names the Brain’s open chat and an earlier one; the name stays as messages come, and goes when it is emptied', () => {
    // (a chat saved before conversations had ids: it is the open one until something is said in it)
    brainSays(said('First question', 30_000));
    expect(brainThreads()[0].id).toBe('open');
    renameBrainThread('open', '  Launch\n plan  ');
    expect(brainThreads()[0]).toMatchObject({ open: true, title: 'Launch plan' });
    // (a message in it keeps the name, and gives it its id)
    addBrainNote(pid(), 'A note.');
    const open = brainThreads()[0];
    expect(open.title).toBe('Launch plan');
    // filed away and opened again, it keeps it too
    const fresh = newBrainThread();
    const past = brainThreads().find((t) => t.id === open.id)!;
    expect(past).toMatchObject({ open: false, title: 'Launch plan' });
    // (other tabs hear the list changed, and the project saves)
    const relisted = events('brain-threads');
    renameBrainThread(open.id, 'Launch plan v2');
    relisted.off();
    expect(relisted.seen).toEqual([expect.objectContaining({ projectId: pid() })]);
    const renamed = brainThreads().find((t) => t.id === open.id)!;
    expect(renamed.title).toBe('Launch plan v2');
    // (renaming doesn't make it newer)
    expect(renamed.updatedAt).toBe(past.updatedAt);
    openBrainThread(open.id);
    expect(brainThreads()[0]).toMatchObject({ id: open.id, open: true, title: 'Launch plan v2' });
    expect(() => renameBrainThread(open.id, '   ')).toThrow('Type a name for the chat.');
    expect(() => renameBrainThread('t-gone', 'X')).toThrow('That chat is no longer there.');
    // emptied: named by what is said next again
    removeBrainThread(open.id);
    brainSays(said('Something else', 40_000));
    expect(brainThreads()[0].title).toBe('Something else');
    // (the empty one it started on wasn't kept)
    expect(brainThreads().some((t) => t.id === fresh.id)).toBe(false);
  });

  it('names a team’s open chat and an earlier one', () => {
    const a = newAgent({ name: `Namer ${Math.random()}`, engine: 'eve', provider: 'custom', model: 'mock' });
    const team = workflows.save({ name: 'Namers', members: [a.id], lead: a.id, steps: [] } as Partial<Team>);
    writeJSON(dataPath('projects', pid(), 'teamchats', `${team.id}.json`), {
      messages: [{ id: 'm1', ts: 1000, from: 'user', text: 'Write a poem', mentions: [] }],
      sessions: {},
      seen: {},
    });
    const open = teamThreads(team.id)[0];
    renameTeamThread(team.id, open.id, 'Poems');
    expect(teamThreads(team.id)[0]).toMatchObject({ open: true, title: 'Poems' });
    newTeamThread(team.id);
    const past = teamThreads(team.id).find((t) => !t.open)!;
    expect(past.title).toBe('Poems');
    const relisted = events('team');
    renameTeamThread(team.id, past.id, 'Old poems');
    relisted.off();
    expect(relisted.seen).toEqual([expect.objectContaining({ teamId: team.id, event: { kind: 'threads' } })]);
    expect(teamThreads(team.id).find((t) => !t.open)!.title).toBe('Old poems');
    expect(teamHistory(team.id).find((t) => t.past)?.title).toBe('Old poems');
    expect(() => renameTeamThread('no-team', past.id, 'X')).toThrow();
    // (a hand-edited file whose title isn't text: named by its first message instead)
    const owner = { kind: 'team' as const, id: team.id };
    filePast(owner, { ...readPast(owner, past.id)!, title: 5 as unknown as string });
    expect(teamHistory(team.id).find((t) => t.past)?.title).toBe('Write a poem');
  });
});

describe("a team's chat", () => {
  const setup = () => {
    const a = newAgent({
      name: `Poet ${Math.random()}`,
      engine: 'eve',
      provider: 'custom',
      model: 'mock',
      toolGroups: [],
    });
    const team = workflows.save({ name: 'Writers', members: [a.id], lead: a.id, steps: [] } as Partial<Team>);
    const session = chats.create(a.id, 'Team: Writers', team.id);
    const messages: TeamMessage[] = [
      { id: 'm1', ts: 1000, from: 'user', text: 'Write a poem', mentions: [] },
      { id: 'm2', ts: 2000, from: a.id, text: 'Here it is.', mentions: [] },
    ];
    writeJSON(dataPath('projects', pid(), 'teamchats', `${team.id}.json`), {
      messages,
      sessions: { [a.id]: session.id },
      seen: { [a.id]: 2 },
    });
    return { a, team, session };
  };

  it('keeps the thread, with the agents’ sessions for it, when a new chat starts; opening it brings both back', () => {
    const { a, team, session } = setup();
    const live = events('team');
    const fresh = newTeamThread(team.id);
    expect(getThread(team.id)).toMatchObject({ messages: [], sessions: {} });
    expect(live.seen.at(-1)).toMatchObject({ teamId: team.id, event: { kind: 'cleared' } });
    // (the agent still remembers the conversation that was filed away)
    expect(chats.get(a.id, session.id)).not.toBeNull();
    const list = teamThreads(team.id);
    expect(list).toHaveLength(2);
    expect(list[0]).toMatchObject({ id: fresh.id, open: true, count: 0 });
    expect(list[1]).toMatchObject({ title: 'Write a poem', count: 2, open: false, updatedAt: 2000 });

    openTeamThread(team.id, list[1].id);
    expect(getThread(team.id)).toMatchObject({
      messages: [{ id: 'm1' }, { id: 'm2' }],
      sessions: { [a.id]: session.id },
    });
    expect(live.seen.at(-1)).toMatchObject({ teamId: team.id, event: { kind: 'thread', id: list[1].id } });
    // (the empty new chat wasn't kept)
    expect(teamThreads(team.id)).toEqual([expect.objectContaining({ id: list[1].id, open: true })]);
    live.off();
  });

  it('deletes an earlier chat, and its agents forget it', () => {
    const { a, team, session } = setup();
    newTeamThread(team.id);
    const past = teamThreads(team.id).find((t) => !t.open)!;
    removeTeamThread(team.id, past.id);
    expect(teamThreads(team.id)).toHaveLength(1);
    expect(chats.get(a.id, session.id)).toBeNull();
    expect(() => removeTeamThread(team.id, past.id)).toThrow('That chat is no longer there.');
  });

  it('empties the open thread when it is the one deleted', () => {
    const { a, team, session } = setup();
    removeTeamThread(team.id, teamThreads(team.id)[0].id);
    expect(getThread(team.id).messages).toEqual([]);
    expect(chats.get(a.id, session.id)).toBeNull();
  });

  it('works for a team whose id can’t be a folder name', () => {
    const a = newAgent({
      name: `Dot ${Math.random()}`,
      engine: 'eve',
      provider: 'custom',
      model: 'mock',
      toolGroups: [],
    });
    const team = workflows.save({
      id: `writers.v2 ${Date.now()}`,
      name: 'Writers v2',
      members: [a.id],
      lead: a.id,
      steps: [],
    } as Partial<Team>);
    writeJSON(dataPath('projects', pid(), 'teamchats', `${team.id}.json`), {
      messages: [{ id: 'm1', ts: 1, from: 'user', text: 'Hi', mentions: [] }],
      sessions: {},
      seen: {},
    });
    newTeamThread(team.id);
    expect(teamThreads(team.id).map((t) => [t.title, t.open])).toEqual([
      ['New chat', true],
      ['Hi', false],
    ]);
    // (kept in a folder named after it, that backups carry)
    expect(
      packPast(pid(), { left: Infinity, omitted: 0, unread: { add: () => {} } }).some((p) =>
        /^teams\/x-[0-9a-f]+\//.test(p.name),
      ),
    ).toBe(true);
  });

  it(`keeps at most ${PAST_KEEP} earlier chats, and lets the agents forget the ones that go`, () => {
    const { a, team } = setup();
    const owner = { kind: 'team' as const, id: team.id };
    const gone = chats.create(a.id, 'Team: Writers', team.id);
    filePast(owner, {
      id: 't_oldest',
      messages: [{ id: 'x', ts: 5, from: 'user', text: 'Oldest', mentions: [] }],
      sessions: { [a.id]: gone.id },
      seen: {},
    });
    for (let i = 1; i < PAST_KEEP; i++)
      filePast(owner, {
        id: `t_${i}`,
        messages: [{ id: 'x', ts: 1000 + i, from: 'user', text: `Chat ${i}`, mentions: [] }],
        sessions: {},
        seen: {},
      });
    expect(pastIds(owner)).toHaveLength(PAST_KEEP);
    newTeamThread(team.id);
    const ids = pastIds(owner);
    expect(ids).toHaveLength(PAST_KEEP);
    expect(ids).not.toContain('t_oldest');
    expect(chats.get(a.id, gone.id)).toBeNull();
  });

  it('shows a change made to an earlier chat outside the dashboard', () => {
    const { team } = setup();
    newTeamThread(team.id);
    const past = teamThreads(team.id).find((t) => !t.open)!;
    const f = dataPath('projects', pid(), 'past-chats', 'teams', team.id, `${past.id}.json`);
    writeJSON(f, {
      id: past.id,
      messages: [{ id: 'm1', ts: 1000, from: 'user', text: 'Write a longer poem', mentions: [] }],
      sessions: {},
      seen: {},
    });
    expect(teamThreads(team.id).find((t) => !t.open)).toMatchObject({ title: 'Write a longer poem', count: 1 });
  });

  it('refuses a team that is not there', () => {
    expect(() => teamThreads('nobody')).toThrow('No such team.');
    expect(() => newTeamThread('../../x')).toThrow('No such team.');
  });
});

describe('backups', () => {
  it('carries the earlier chats, and puts back only names that are theirs', () => {
    brainSays(said('Back me up', 9000));
    newBrainThread();
    const packed = packPast(pid(), { left: Infinity, omitted: 0, unread: { add: () => {} } });
    expect(
      packed.some((p) => /^brain\/[\w-]+\.json$/.test(p.name) && JSON.stringify(p.data).includes('Back me up')),
    ).toBe(true);
    const into = `restored-${Date.now()}`;
    unpackPast(into, [
      ...packed,
      { name: '../../settings.json', data: { x: 1 } },
      { name: 'brain/../../x.json', data: {} },
    ]);
    expect(
      packPast(into, { left: Infinity, omitted: 0, unread: { add: () => {} } })
        .map((p) => p.name)
        .sort(),
    ).toEqual(packed.map((p) => p.name).sort());
  });

  it('takes the newest first, as many as fit, and counts the rest', () => {
    const into = `budget-${Date.now()}`;
    const old = filePast<{ id?: string; messages: unknown[] }>(
      { kind: 'brain' },
      { messages: [{ role: 'user', text: 'old', ts: 1 }] },
      into,
    );
    // (written later: newer)
    const t = Date.now() / 1000;
    fs.utimesSync(dataPath('projects', into, 'past-chats', 'brain', `${old}.json`), t - 60, t - 60);
    const fresh = filePast<{ id?: string; messages: unknown[] }>(
      { kind: 'brain' },
      { messages: [{ role: 'user', text: 'new', ts: 2 }] },
      into,
    );
    const one = fs.statSync(dataPath('projects', into, 'past-chats', 'brain', `${fresh}.json`)).size;
    const budget = { left: one, omitted: 0, unread: { add: () => {} } };
    expect(packPast(into, budget).map((p) => p.name)).toEqual([`brain/${fresh}.json`]);
    expect(budget.omitted).toBe(1);
  });
});

describe('the routes', () => {
  let base = '';
  const server = http.createServer(async (req, res) => {
    if (!(await handleRpc(req, res, '/api'))) res.writeHead(404).end();
  });
  beforeAll(async () => {
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    base = `http://127.0.0.1:${(server.address() as net.AddressInfo).port}`;
  });
  afterAll(() => closeServer(server));
  const send = async (method: string, p: string) => {
    const r = await fetch(base + p, { method, headers: { 'content-type': 'application/json' } });
    return { status: r.status, json: (await r.json()) as unknown };
  };

  it('renames the Brain’s and a team’s chats, refusing an empty name in plain words', async () => {
    brainSays(said('Rename me', 50_000));
    const open = ((await send('GET', '/api/brain/chats')).json as { id: string }[])[0];
    const put = async (p: string, body: unknown) => {
      const r = await fetch(base + p, {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      });
      return { status: r.status, json: (await r.json()) as unknown };
    };
    expect(await put(`/api/brain/chats/${open.id}`, { title: 'Named' })).toEqual({ status: 200, json: { ok: true } });
    expect(((await send('GET', '/api/brain/chats')).json as { title: string }[])[0].title).toBe('Named');
    expect(await put(`/api/brain/chats/${open.id}`, { title: ' ' })).toEqual({
      status: 400,
      json: { error: 'Type a name for the chat.' },
    });
    // (a chat that is gone isn't there: 404, but a blank name for it is still yours to fix)
    expect(await put('/api/brain/chats/t-gone', { title: 'X' })).toEqual({
      status: 404,
      json: { error: 'That chat is no longer there.' },
    });
    expect((await put('/api/brain/chats/t-gone', { title: ' ' })).status).toBe(400);
    expect(await put('/api/teams/no-team/chats/t-x', { title: 'X' })).toMatchObject({ status: 404 });

    const a = newAgent({ name: `Renamer ${Math.random()}`, engine: 'eve', provider: 'custom', model: 'mock' });
    const team = workflows.save({ name: 'Renamers', members: [a.id], lead: a.id, steps: [] } as Partial<Team>);
    writeJSON(dataPath('projects', pid(), 'teamchats', `${team.id}.json`), {
      messages: [{ id: 'm1', ts: 1, from: 'user', text: 'Plan the week', mentions: [] }],
      sessions: {},
      seen: {},
    });
    const teamChats = async () =>
      (await send('GET', `/api/teams/${team.id}/chats`)).json as { id: string; title: string; open: boolean }[];
    const first = (await teamChats())[0];
    expect(await put(`/api/teams/${team.id}/chats/${first.id}`, { title: 'Week plan' })).toEqual({
      status: 200,
      json: { ok: true },
    });
    expect((await teamChats())[0]).toMatchObject({ open: true, title: 'Week plan' });
    expect(await put(`/api/teams/${team.id}/chats/t-gone`, { title: 'X' })).toEqual({
      status: 404,
      json: { error: 'That chat is no longer there.' },
    });
    expect(await put(`/api/teams/${team.id}/chats/${first.id}`, { title: ' ' })).toEqual({
      status: 400,
      json: { error: 'Type a name for the chat.' },
    });
  });

  it('lists, starts, opens and deletes the Brain’s chats', async () => {
    brainSays(said('Over the wire', 20_000));
    const made = (await send('POST', '/api/brain/chats')).json as { id: string };
    const list = (await send('GET', '/api/brain/chats')).json as { id: string; open: boolean; title: string }[];
    expect(list[0]).toMatchObject({ id: made.id, open: true });
    const old = list.find((t) => t.title === 'Over the wire')!;
    expect(await send('POST', `/api/brain/chats/${old.id}/open`)).toEqual({ status: 200, json: { id: old.id } });
    expect(await send('POST', '/api/brain/chats/t-gone/open')).toEqual({
      status: 404,
      json: { error: 'That chat is no longer there.' },
    });
    expect(await send('DELETE', `/api/brain/chats/${old.id}`)).toEqual({ status: 200, json: { ok: true } });
  });

  it('lists, starts, opens and deletes a team’s chats', async () => {
    const { team } = (() => {
      const a = newAgent({
        name: `Wire ${Math.random()}`,
        engine: 'eve',
        provider: 'custom',
        model: 'mock',
        toolGroups: [],
      });
      const t = workflows.save({ name: 'Wire team', members: [a.id], lead: a.id, steps: [] } as Partial<Team>);
      writeJSON(dataPath('projects', pid(), 'teamchats', `${t.id}.json`), {
        messages: [{ id: 'm1', ts: 1, from: 'user', text: 'Hello team', mentions: [] }],
        sessions: {},
        seen: {},
      });
      return { team: t };
    })();
    const made = (await send('POST', `/api/teams/${team.id}/chats`)).json as { id: string };
    const list = (await send('GET', `/api/teams/${team.id}/chats`)).json as {
      id: string;
      open: boolean;
      title: string;
    }[];
    expect(list.map((t) => [t.title, t.open])).toEqual([
      ['New chat', true],
      ['Hello team', false],
    ]);
    expect(list[0].id).toBe(made.id);
    expect((await send('POST', `/api/teams/${team.id}/chats/${list[1].id}/open`)).json).toEqual({ id: list[1].id });
    expect(await send('DELETE', `/api/teams/${team.id}/chats/t-gone`)).toEqual({
      status: 404,
      json: { error: 'That chat is no longer there.' },
    });
    expect((await send('GET', '/api/teams/nobody/chats')).status).toBe(404);
  });
});
