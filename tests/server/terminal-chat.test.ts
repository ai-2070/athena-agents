// A Claude Code agent's terminal opened from its chat carries on that chat's conversation, and what is said in the
// terminal goes back into the chat (read from the file Claude Code keeps). A message sent in the chat takes the
// conversation back: the terminal's turns come in first, the terminal is ended, and the chat's run resumes it.
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import type { ChildProcess } from 'node:child_process';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Chat, ChatItem } from '../../shared/types.ts';

const started = vi.hoisted(() => [] as { file: string; argv: string[] }[]);
const runs = vi.hoisted(() => [] as string[][]);
vi.mock('@lydell/node-pty', () => {
  const spawn = (file: string, argv: string[]) => {
    started.push({ file, argv });
    const exits = new Set<(e: { exitCode: number }) => void>();
    let exited = false;
    const exit = (exitCode = 0) => {
      if (exited) return;
      exited = true;
      for (const f of [...exits]) f({ exitCode });
    };
    return {
      pid: 1,
      onData: () => ({ dispose: () => {} }),
      onExit: (f: (e: { exitCode: number }) => void) => {
        exits.add(f);
        return { dispose: () => exits.delete(f) };
      },
      kill: () => queueMicrotask(() => exit(1)),
      write: () => {},
      resize: () => {},
    };
  };
  return { default: { spawn }, spawn };
});
// a `claude -p` that answers each message it reads, and exits once its input closes
vi.mock('../../server/util.ts', async (orig) => {
  const real = await orig<typeof import('../../server/util.ts')>();
  return {
    ...real,
    which: (cmd: string) => (cmd === 'claude' ? 'claude' : real.which(cmd)),
    killTree: (child: ChildProcess) => (child.stdout as PassThrough | null)?.end(),
    spawnCommand: (cmd: string, args: string[]) => {
      if (cmd !== 'claude') return real.spawnCommand(cmd, args);
      runs.push(args);
      const child = new EventEmitter() as ChildProcess & EventEmitter;
      const stdout = new PassThrough();
      const stdin = new PassThrough();
      Object.assign(child, { stdout, stderr: new PassThrough(), stdin, exitCode: null, pid: 0 });
      const out = (o: object) => stdout.write(`${JSON.stringify(o)}\n`);
      const session = args.includes('--resume') ? args[args.indexOf('--resume') + 1] : 'fresh-session';
      stdin.on('data', (d: Buffer) => {
        for (const line of String(d).split('\n').filter(Boolean)) {
          const m = JSON.parse(line) as { uuid: string; message: { content: string } };
          out({ type: 'system', subtype: 'init', session_id: session });
          out({ type: 'user', isReplay: true, uuid: m.uuid, message: { role: 'user', content: m.message.content } });
          out({ type: 'assistant', message: { id: 'm1', content: [{ type: 'text', text: 'Done in the chat.' }] } });
          out({ type: 'result', subtype: 'success', result: 'Done in the chat.', is_error: false, usage: {} });
        }
      });
      stdin.on('finish', () => stdout.end());
      stdout.on('end', () => setImmediate(() => child.emit('close', 0)));
      return child;
    },
  };
});

const { createTerminal, closeAll, closeTerminal, listTerminals, syncChatTerminal, syncTerminal } =
  await import('../../server/terminals.ts');
const { addTranscript } = await import('../../server/claude-transcript.ts');
const { startRun } = await import('../../server/engines/index.ts');
const { newAgent } = await import('../../server/library.ts');
const { chats } = await import('../../server/store.ts');

afterEach(() => closeAll());

const after = (argv: string[], flag: string) => (argv.includes(flag) ? argv[argv.indexOf(flag) + 1] : undefined);
// (CLAUDE_CONFIG_DIR is a throwaway folder in server tests: tests/server/setup.ts)
const transcript = (id: string) => {
  const dir = path.join(process.env.CLAUDE_CONFIG_DIR!, 'projects', 'ws');
  fs.mkdirSync(dir, { recursive: true });
  return path.join(dir, `${id}.jsonl`);
};
const you = (text: string) => ({
  type: 'user',
  message: { role: 'user', content: text },
  timestamp: '2026-12-01T10:00:00Z',
});
const it_ = (content: unknown[]) => ({ type: 'assistant', message: { role: 'assistant', content } });
const write = (id: string, ...lines: object[]) =>
  fs.appendFileSync(transcript(id), lines.map((l) => `${JSON.stringify(l)}\n`).join(''));
const said = (items: ChatItem[]) =>
  items.flatMap((i) =>
    i.type === 'user' || i.type === 'assistant'
      ? [`${i.type}: ${i.text}`]
      : i.type === 'tool'
        ? [`tool: ${i.name}`]
        : [],
  );
const coder = () => newAgent({ name: 'Coder', engine: 'claude-code', model: 'sonnet', toolGroups: [] });
const chatWith = (agentId: string, sessionId: string | null, items: ChatItem[] = []): Chat => {
  const c = chats.create(agentId);
  Object.assign(c, { sessionId, items, ...(sessionId ? { sessionEngine: 'claude-code' } : {}) });
  return chats.save(c);
};

describe('addTranscript()', () => {
  it("adds your messages, its answers and its tools, but not commands or a helper's side conversation", () => {
    const items: ChatItem[] = [];
    const lines = [
      you('Fix the login page'),
      { ...you('<command-name>/model</command-name>') },
      { ...you('Caveat: the messages below were generated by the user'), isMeta: true },
      it_([{ type: 'thinking', thinking: '…' }]),
      it_([{ type: 'text', text: 'Looking at it.' }]),
      it_([{ type: 'tool_use', id: 'tu1', name: 'Read', input: { file_path: 'login.tsx' } }]),
      { ...it_([{ type: 'text', text: 'side talk' }]), isSidechain: true },
    ];
    expect(addTranscript(items, lines.map((l) => JSON.stringify(l)).join('\n'))).toBe(3);
    expect(said(items)).toEqual(['user: Fix the login page', 'assistant: Looking at it.', 'tool: Read']);
    expect(items[0].ts).toBe(Date.parse('2026-12-01T10:00:00Z'));
    // (a tool's result read later finds its call)
    const more = [
      {
        type: 'user',
        message: {
          content: [{ type: 'tool_result', tool_use_id: 'tu1', content: [{ type: 'text', text: 'file text' }] }],
        },
      },
      it_([{ type: 'text', text: 'Fixed.' }]),
      it_([{ type: 'text', text: 'It works now.' }]),
    ];
    addTranscript(items, more.map((l) => JSON.stringify(l)).join('\n'));
    expect(items[2]).toMatchObject({ type: 'tool', result: 'file text', status: 'done' });
    expect(said(items).at(-1)).toBe('assistant: Fixed.\n\nIt works now.');
  });
});

describe("a Claude Code agent's terminal opened from its chat", () => {
  it("carries on the chat's conversation, and says whose it is", async () => {
    const agent = coder();
    write('11111111-1111-4111-8111-111111111111', you('earlier'));
    const chat = chatWith(agent.id, '11111111-1111-4111-8111-111111111111', [{ type: 'user', text: 'earlier' }]);
    const t = await createTerminal({ kind: 'agent', agent, chat });
    expect(after(started.at(-1)!.argv, '--resume')).toBe('11111111-1111-4111-8111-111111111111');
    expect(started.at(-1)!.argv).not.toContain('--session-id');
    expect(listTerminals().find((x) => x.id === t.id)?.chatId).toBe(chat.id);
    // (asked again, from another tab: the same terminal, never a second program on the conversation)
    const count = started.length;
    expect((await createTerminal({ kind: 'agent', agent, chat })).id).toBe(t.id);
    expect(started.length).toBe(count);
  });

  it('gives a chat with nothing said yet its own new conversation', async () => {
    const agent = coder();
    const chat = chatWith(agent.id, null);
    await createTerminal({ kind: 'agent', agent, chat });
    const session = after(started.at(-1)!.argv, '--session-id');
    expect(session).toMatch(/^[0-9a-f-]{36}$/);
    expect(chats.get(agent.id, chat.id)).toMatchObject({ sessionId: session, sessionEngine: 'claude-code' });
  });

  it("starts afresh, and leaves the chat as it is, when Claude Code doesn't have the chat's conversation", async () => {
    const agent = coder();
    const chat = chatWith(agent.id, null, [{ type: 'user', text: 'said on another engine' }]);
    const t = await createTerminal({ kind: 'agent', agent, chat });
    expect(started.at(-1)!.argv).toContain('--session-id');
    expect(listTerminals().find((x) => x.id === t.id)?.chatId).toBeUndefined();
    expect(chats.get(agent.id, chat.id)?.sessionId).toBeNull();
  });

  it('brings what was said in it into the chat: so far when asked, the rest when it closes', async () => {
    const agent = coder();
    const id = '22222222-2222-4222-8222-222222222222';
    write(id, you('in the chat'), it_([{ type: 'text', text: 'chat answer' }]));
    const chat = chatWith(agent.id, id, [
      { type: 'user', text: 'in the chat' },
      { type: 'assistant', text: 'chat answer' },
    ]);
    const t = await createTerminal({ kind: 'agent', agent, chat });
    write(id, you('in the terminal'), it_([{ type: 'text', text: 'terminal answer' }]));
    expect(syncTerminal(t.id)).toBe(true);
    // (nothing new: nothing added twice)
    expect(syncTerminal(t.id)).toBe(false);
    write(id, you('one more'), it_([{ type: 'tool_use', id: 'tu9', name: 'Bash', input: { command: 'ls' } }]));
    closeTerminal(t.id);
    // (a tool it was still using when it closed never finishes)
    expect(chats.get(agent.id, chat.id)!.items.at(-1)).toMatchObject({ type: 'tool', status: 'error' });
    expect(said(chats.get(agent.id, chat.id)!.items)).toEqual([
      'user: in the chat',
      'assistant: chat answer',
      'user: in the terminal',
      'assistant: terminal answer',
      'user: one more',
      'tool: Bash',
    ]);
  });

  it('brings what was said in it into its chat when asked by the chat (a fork), and keeps going', async () => {
    const agent = coder();
    const other = coder();
    const id = '44444444-4444-4444-8444-444444444444';
    write(id, you('in the chat'));
    const chat = chatWith(agent.id, id, [{ type: 'user', text: 'in the chat' }]);
    const t = await createTerminal({ kind: 'agent', agent, chat });
    write(id, you('in the terminal'), it_([{ type: 'text', text: 'terminal answer' }]));
    // (another agent's chat id is no way in)
    expect(syncChatTerminal(other.id, chat.id)).toBe(false);
    expect(syncChatTerminal(agent.id, chat.id)).toBe(true);
    expect(said(chats.get(agent.id, chat.id)!.items)).toEqual([
      'user: in the chat',
      'user: in the terminal',
      'assistant: terminal answer',
    ]);
    expect(listTerminals().find((x) => x.id === t.id)).toMatchObject({ chatId: chat.id, exited: false });
  });

  it('a message sent in the chat takes the conversation back: the terminal ends and the chat resumes it', async () => {
    const agent = coder();
    const id = '33333333-3333-4333-8333-333333333333';
    write(id, you('first'));
    const chat = chatWith(agent.id, id, [{ type: 'user', text: 'first' }]);
    await createTerminal({ kind: 'agent', agent, chat });
    write(id, you('from the terminal'), it_([{ type: 'text', text: 'terminal answer' }]));
    const live = chats.get(agent.id, chat.id)!;
    await startRun(agent, live, 'back in the chat').promise;
    expect(listTerminals()).toEqual([]);
    expect(after(runs.at(-1)!, '--resume')).toBe(id);
    expect(said(live.items)).toEqual([
      'user: first',
      'user: from the terminal',
      'assistant: terminal answer',
      'user: back in the chat',
      'assistant: Done in the chat.',
    ]);
    // and opening the terminal again carries on with the chat's turn too
    await createTerminal({ kind: 'agent', agent, chat: chats.get(agent.id, chat.id) });
    expect(after(started.at(-1)!.argv, '--resume')).toBe(id);
  });
});
