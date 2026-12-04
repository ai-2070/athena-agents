// An agent's terminal remembers the engine, model and effort it started with, and a restart in its place (after the
// agent changed) closes the old one; a Claude Code conversation carries on when Claude Code saved it.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';

const started = vi.hoisted(() => [] as { file: string; argv: string[] }[]);
vi.mock('@lydell/node-pty', () => {
  const spawn = (file: string, argv: string[]) => {
    started.push({ file, argv });
    return { pid: 1, onData: () => {}, onExit: () => {}, kill: () => {}, write: () => {}, resize: () => {} };
  };
  return { default: { spawn }, spawn };
});
vi.mock('../../server/util.ts', async (orig) => {
  const real = await orig<typeof import('../../server/util.ts')>();
  return { ...real, which: (cmd: string) => (cmd === 'claude' || cmd === 'codex' ? cmd : real.which(cmd)) };
});

const { createTerminal, closeAll, listTerminals } = await import('../../server/terminals.ts');
const { newAgent } = await import('../../server/library.ts');

const after = (argv: string[], flag: string) => (argv.includes(flag) ? argv[argv.indexOf(flag) + 1] : undefined);
// (HOME is a throwaway folder in server tests)
const saveConversation = (id: string) => {
  const dir = path.join(process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude'), 'projects', 'ws');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, `${id}.jsonl`), '{}\n');
};

describe("an agent's terminal", () => {
  it('says what it started on, and a Claude Code one has its own session id', () => {
    const agent = newAgent({ name: 'Coder', engine: 'claude-code', model: 'sonnet', effort: 'high' });
    const t = createTerminal({ kind: 'agent', agent });
    const id = after(started.at(-1)!.argv, '--session-id');
    expect(id).toMatch(/^[0-9a-f-]{36}$/);
    expect(listTerminals().find((x) => x.id === t.id)?.launch).toEqual({
      engine: 'claude-code',
      model: 'sonnet',
      effort: 'high',
    });
    closeAll();
  });

  it('a restart on another model closes the old one and carries on with the saved conversation', () => {
    const agent = newAgent({ name: 'Coder', engine: 'claude-code', model: 'sonnet' });
    const first = createTerminal({ kind: 'agent', agent });
    const session = after(started.at(-1)!.argv, '--session-id')!;
    saveConversation(session);
    const second = createTerminal({ kind: 'agent', agent: { ...agent, model: 'opus' }, replaces: first.id });
    const argv = started.at(-1)!.argv;
    expect(after(argv, '--resume')).toBe(session);
    expect(after(argv, '--model')).toBe('opus');
    expect(argv).not.toContain('--session-id');
    expect(listTerminals().map((x) => x.id)).toEqual([second.id]);
    expect(listTerminals()[0].launch?.model).toBe('opus');
    closeAll();
  });

  it('starts a new conversation when nothing was said yet, or the program changed', () => {
    const agent = newAgent({ name: 'Coder', engine: 'claude-code', model: 'sonnet' });
    const first = createTerminal({ kind: 'agent', agent });
    const session = after(started.at(-1)!.argv, '--session-id')!;
    const second = createTerminal({ kind: 'agent', agent: { ...agent, model: 'opus' }, replaces: first.id });
    expect(started.at(-1)!.argv).not.toContain('--resume');
    expect(after(started.at(-1)!.argv, '--session-id')).not.toBe(session);
    const third = createTerminal({
      kind: 'agent',
      agent: { ...agent, engine: 'codex', model: '' },
      replaces: second.id,
    });
    expect(started.at(-1)!.file).toContain('codex');
    expect(started.at(-1)!.argv).not.toContain('--resume');
    expect(listTerminals().map((x) => x.id)).toEqual([third.id]);
    closeAll();
  });

  it("doesn't close another agent's terminal it is told to replace", () => {
    const one = newAgent({ name: 'One', engine: 'claude-code' });
    const two = newAgent({ name: 'Two', engine: 'claude-code' });
    const a = createTerminal({ kind: 'agent', agent: one });
    const b = createTerminal({ kind: 'agent', agent: two, replaces: a.id });
    expect(
      listTerminals()
        .map((x) => x.id)
        .sort(),
    ).toEqual([a.id, b.id].sort());
    closeAll();
  });
});
