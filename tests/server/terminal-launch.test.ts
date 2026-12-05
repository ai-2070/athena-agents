// An agent's terminal remembers the engine, model and effort it started with, and a restart in its place (after the
// agent changed, or Start again on one that ended) ends the old one first; a Claude Code conversation carries on when
// Claude Code saved it.
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';

interface FakePty {
  pid: number;
  file: string;
  /** the signals it was sent */
  killed: string[];
  /** it ends as soon as it is sent a signal (or only when exit() is called) */
  endsOnKill: boolean;
  exit: (exitCode?: number) => void;
}
const started = vi.hoisted(() => [] as { file: string; argv: string[] }[]);
const ptys = vi.hoisted(() => [] as FakePty[]);
const failNext = vi.hoisted(() => ({ spawn: false }));
vi.mock('@lydell/node-pty', () => {
  const spawn = (file: string, argv: string[]) => {
    started.push({ file, argv });
    if (failNext.spawn) {
      failNext.spawn = false;
      throw new Error('out of terminals');
    }
    const exits = new Set<(e: { exitCode: number }) => void>();
    const p = {
      pid: 1,
      file,
      killed: [] as string[],
      endsOnKill: true,
      exited: false,
      exit: (exitCode = 0) => {
        if (p.exited) return;
        p.exited = true;
        for (const f of [...exits]) f({ exitCode });
      },
      onData: () => ({ dispose: () => {} }),
      onExit: (f: (e: { exitCode: number }) => void) => {
        exits.add(f);
        return { dispose: () => exits.delete(f) };
      },
      kill: (signal?: string) => {
        p.killed.push(signal || 'SIGHUP');
        if (p.endsOnKill) queueMicrotask(() => p.exit(1));
      },
      write: () => {},
      resize: () => {},
    };
    ptys.push(p);
    return p;
  };
  return { default: { spawn }, spawn };
});
vi.mock('../../server/util.ts', async (orig) => {
  const real = await orig<typeof import('../../server/util.ts')>();
  return {
    ...real,
    which: (cmd: string) => (cmd === 'claude' || cmd === 'codex' ? cmd : cmd === 'pi' ? null : real.which(cmd)),
  };
});

const { createTerminal, closeAll, closeTerminal, listTerminals } = await import('../../server/terminals.ts');
const { newAgent } = await import('../../server/library.ts');
const { activeProject, setActiveProject } = await import('../../server/store.ts');
const { createProject } = await import('../../server/projects.ts');

const after = (argv: string[], flag: string) => (argv.includes(flag) ? argv[argv.indexOf(flag) + 1] : undefined);
// (CLAUDE_CONFIG_DIR is a throwaway folder in server tests: tests/server/setup.ts)
afterEach(() => {
  closeAll();
  vi.useRealTimers();
});
const ids = () =>
  listTerminals()
    .map((x) => x.id)
    .sort();
const saveConversation = (id: string) => {
  const dir = path.join(process.env.CLAUDE_CONFIG_DIR!, 'projects', 'ws');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, `${id}.jsonl`), '{}\n');
};

describe("an agent's terminal", () => {
  it('says what it started on, and a Claude Code one has its own session id', async () => {
    const agent = newAgent({ name: 'Coder', engine: 'claude-code', model: 'sonnet', effort: 'high' });
    const t = await createTerminal({ kind: 'agent', agent });
    const id = after(started.at(-1)!.argv, '--session-id');
    expect(id).toMatch(/^[0-9a-f-]{36}$/);
    expect(listTerminals().find((x) => x.id === t.id)?.launch).toEqual({
      engine: 'claude-code',
      model: 'sonnet',
      effort: 'high',
    });
  });

  it('a restart on another model closes the old one and carries on with the saved conversation', async () => {
    const agent = newAgent({ name: 'Coder', engine: 'claude-code', model: 'sonnet' });
    const first = await createTerminal({ kind: 'agent', agent });
    const session = after(started.at(-1)!.argv, '--session-id')!;
    saveConversation(session);
    const second = await createTerminal({ kind: 'agent', agent: { ...agent, model: 'opus' }, replaces: first.id });
    const argv = started.at(-1)!.argv;
    expect(after(argv, '--resume')).toBe(session);
    expect(after(argv, '--model')).toBe('opus');
    expect(argv).not.toContain('--session-id');
    expect(listTerminals().map((x) => x.id)).toEqual([second.id]);
    expect(listTerminals()[0].launch?.model).toBe('opus');
  });

  it('starts a new conversation when nothing was said yet, or the program changed', async () => {
    const agent = newAgent({ name: 'Coder', engine: 'claude-code', model: 'sonnet' });
    const first = await createTerminal({ kind: 'agent', agent });
    const session = after(started.at(-1)!.argv, '--session-id')!;
    const second = await createTerminal({ kind: 'agent', agent: { ...agent, model: 'opus' }, replaces: first.id });
    expect(started.at(-1)!.argv).not.toContain('--resume');
    expect(after(started.at(-1)!.argv, '--session-id')).not.toBe(session);
    const third = await createTerminal({
      kind: 'agent',
      agent: { ...agent, engine: 'codex', model: '' },
      replaces: second.id,
    });
    expect(started.at(-1)!.file).toContain('codex');
    expect(started.at(-1)!.argv).not.toContain('--resume');
    expect(listTerminals().map((x) => x.id)).toEqual([third.id]);
  });

  it("doesn't close another agent's terminal it is told to replace", async () => {
    const one = newAgent({ name: 'One', engine: 'claude-code' });
    const two = newAgent({ name: 'Two', engine: 'claude-code' });
    const a = await createTerminal({ kind: 'agent', agent: one });
    const b = await createTerminal({ kind: 'agent', agent: two, replaces: a.id });
    expect(
      listTerminals()
        .map((x) => x.id)
        .sort(),
    ).toEqual([a.id, b.id].sort());
  });
});

describe('a restart in place of a running terminal', () => {
  const coder = () => newAgent({ name: 'Coder', engine: 'claude-code', model: 'sonnet' });

  it('starts the new program only once the old one has ended', async () => {
    const agent = coder();
    const first = await createTerminal({ kind: 'agent', agent });
    const old = ptys.at(-1)!;
    old.endsOnKill = false;
    const count = started.length;
    const restarting = createTerminal({ kind: 'agent', agent: { ...agent, model: 'opus' }, replaces: first.id });
    await new Promise((r) => setTimeout(r, 20));
    expect(old.killed).toEqual(['SIGHUP']);
    expect(started.length).toBe(count);
    old.exit(0);
    const second = await restarting;
    expect(started.length).toBe(count + 1);
    expect(ids()).toEqual([second.id]);
  });

  it.skipIf(process.platform === 'win32')(
    "kills the old program when it doesn't end, then starts the new one",
    async () => {
      vi.useFakeTimers();
      const agent = coder();
      const first = await createTerminal({ kind: 'agent', agent });
      const old = ptys.at(-1)!;
      old.endsOnKill = false;
      const count = started.length;
      const restarting = createTerminal({ kind: 'agent', agent: { ...agent, model: 'opus' }, replaces: first.id });
      await vi.advanceTimersByTimeAsync(4000);
      expect(started.length).toBe(count);
      await vi.advanceTimersByTimeAsync(1500);
      expect(old.killed).toEqual(['SIGHUP', 'SIGKILL']);
      old.exit(137);
      await restarting;
      expect(started.length).toBe(count + 1);
    },
  );

  it('asked for twice at once (two tabs), makes one new terminal', async () => {
    const agent = coder();
    const first = await createTerminal({ kind: 'agent', agent });
    const [a, b] = await Promise.all([
      createTerminal({ kind: 'agent', agent: { ...agent, model: 'opus' }, replaces: first.id }),
      createTerminal({ kind: 'agent', agent: { ...agent, model: 'opus' }, replaces: first.id }),
    ]);
    expect(a.id).toBe(b.id);
    expect(ids()).toEqual([a.id]);
  });

  // (Windows doesn't look for the program first: a missing one fails when it starts)
  it.skipIf(process.platform === 'win32')("leaves the old one running when the new program isn't there", async () => {
    const agent = coder();
    const first = await createTerminal({ kind: 'agent', agent });
    const old = ptys.at(-1)!;
    await expect(
      createTerminal({ kind: 'agent', agent: { ...agent, engine: 'pi', model: '' }, replaces: first.id }),
    ).rejects.toThrow(/pi was not found/);
    expect(old.killed).toEqual([]);
    expect(ids()).toEqual([first.id]);
  });

  it('belongs to the project it was asked in, even when another one is opened while the old program ends', async () => {
    const agent = coder();
    const home = activeProject().id;
    const first = await createTerminal({ kind: 'agent', agent });
    const old = ptys.at(-1)!;
    old.endsOnKill = false;
    const restarting = createTerminal({ kind: 'agent', agent: { ...agent, model: 'opus' }, replaces: first.id });
    await new Promise((r) => setTimeout(r, 20));
    const other = await createProject({ name: 'Elsewhere' });
    setActiveProject(other.id);
    try {
      old.exit(0);
      const second = await restarting;
      expect(listTerminals().find((x) => x.id === second.id)?.projectId).toBe(home);
    } finally {
      setActiveProject(home);
    }
  });

  it("says the old one was ended when the new one couldn't start after all, and leaves no files of its own", async () => {
    const agent = coder();
    const first = await createTerminal({ kind: 'agent', agent });
    const runtime = path.join(process.env.DASH_DATA!, 'runtime', agent.id);
    const before = fs.readdirSync(runtime).sort();
    failNext.spawn = true;
    await expect(
      createTerminal({ kind: 'agent', agent: { ...agent, model: 'opus' }, replaces: first.id }),
    ).rejects.toThrow(/old terminal was ended, but the new one couldn't start: out of terminals/);
    expect(ids()).toEqual([]);
    // (the old one's files went with it, and the new one's too)
    expect(fs.readdirSync(runtime).filter((n) => !before.includes(n))).toEqual([]);
    expect(fs.readdirSync(runtime).length).toBeLessThan(before.length);
  });
});

describe('Start again on a terminal that ended', () => {
  it('replaces it: the ended one goes, and a saved Claude Code conversation carries on', async () => {
    const agent = newAgent({ name: 'Coder', engine: 'claude-code', model: 'sonnet' });
    const first = await createTerminal({ kind: 'agent', agent });
    const session = after(started.at(-1)!.argv, '--session-id')!;
    saveConversation(session);
    ptys.at(-1)!.exit(0);
    expect(listTerminals()[0].exited).toBe(true);
    const again = await createTerminal({ kind: 'agent', agent, replaces: first.id });
    expect(after(started.at(-1)!.argv, '--resume')).toBe(session);
    expect(ids()).toEqual([again.id]);
  });
});

describe("a Claude Code terminal's list entry", () => {
  it('says a restart carries on its conversation only once Claude Code saved it', async () => {
    const agent = newAgent({ name: 'Coder', engine: 'claude-code', model: 'sonnet' });
    const t = await createTerminal({ kind: 'agent', agent });
    expect(listTerminals()[0].resumes).toBeUndefined();
    saveConversation(after(started.at(-1)!.argv, '--session-id')!);
    // (looked for again a moment later, not on every read of the list)
    vi.useFakeTimers({ now: Date.now() + 5000 });
    expect(listTerminals()[0].resumes).toBe(true);
    vi.useRealTimers();
    const next = await createTerminal({ kind: 'agent', agent: { ...agent, model: 'opus' }, replaces: t.id });
    expect(listTerminals().find((x) => x.id === next.id)?.resumes).toBe(true);
    closeTerminal(next.id);
  });
});
