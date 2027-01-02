// The Brain's quick questions on Claude Code (approvals, routing, memory): on your Claude login, like its turns.
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { RunOptions } from '../../server/util.ts';

const calls = vi.hoisted(() => [] as { args: string[]; env: Record<string, string | undefined> }[]);
vi.mock('../../server/util.ts', async (orig) => {
  const real = await orig<typeof import('../../server/util.ts')>();
  return {
    ...real,
    which: (cmd: string) => (cmd === 'claude' ? '/usr/bin/claude' : real.which(cmd)),
    run: async (_cmd: string, args: string[], { env }: RunOptions = {}) => {
      calls.push({ args, env: { ...process.env, ...env } });
      return { code: 0, stdout: '{"result":"Hello."}', stderr: '' };
    },
  };
});
const { think } = await import('../../server/brain.ts');
const { saveSettings } = await import('../../server/store.ts');

const saved = { ...process.env };
afterEach(() => {
  for (const k of Object.keys(process.env)) if (!(k in saved)) delete process.env[k];
});

describe('think() on Claude Code', () => {
  it('leaves out keys and addresses in the environment that would win over the login', async () => {
    saveSettings({ brain: { provider: 'claude', model: 'haiku' } });
    Object.assign(process.env, {
      ANTHROPIC_API_KEY: 'sk-env',
      ANTHROPIC_BASE_URL: 'https://proxy.example',
      KEEP_ME: '1',
    });
    expect(await think('system', 'user')).toBe('Hello.');
    const { env } = calls.find((c) => c.args.includes('-p'))!;
    expect(env.ANTHROPIC_API_KEY).toBeUndefined();
    expect(env.ANTHROPIC_BASE_URL).toBeUndefined();
    expect(env.KEEP_ME).toBe('1');
  });
});
