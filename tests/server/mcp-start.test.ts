// The starter Codex runs an MCP server through when the server has keys Codex mustn't have (server/mcp-start.ts).
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { START_SCRIPT } from '../../server/util.ts';
import { until } from './wait.ts';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mcp-start-'));
afterAll(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 }));

// says what it was given, then answers each line until its input closes
const script = path.join(dir, 'server.cjs');
fs.writeFileSync(
  script,
  `const say = (o) => process.stdout.write(JSON.stringify(o) + '\\n');
say({ pid: process.pid, cwd: process.cwd(), args: process.argv.slice(2), keys: Object.keys(process.env), key: process.env.OPENAI_API_KEY });
if (process.argv.includes('stays')) setInterval(() => {}, 1000);
require('readline').createInterface({ input: process.stdin }).on('line', (l) => say({ line: l }))
  .on('close', () => process.argv.includes('stays') || process.exit(7));`,
);
const start = (args: string[], env: Record<string, string>) => {
  const child = spawn(process.execPath, [START_SCRIPT, ...args], {
    cwd: path.dirname(START_SCRIPT),
    env: { ...process.env, ...env },
    stdio: ['pipe', 'pipe', 'inherit'],
  });
  let text = '';
  child.stdout.on('data', (d: Buffer) => (text += d));
  const code = new Promise<number | null>((r) => child.on('exit', r));
  const said = () =>
    text
      .split('\n')
      .slice(0, -1)
      .map((l) => JSON.parse(l) as Record<string, unknown>);
  return { child, said, code };
};

describe('mcp-start', () => {
  it('gives the server its keys by their own names, in its folder, with its input and output', async () => {
    const odd = ['a b', 'x=1&y=2', '"q"', '--', 'ä'];
    const { child, said, code } = start(
      [dir, 'OPENAI_API_KEY=OURS_0', '--', process.execPath, script, ...odd],
      // (one of Codex's own, which this server isn't to have)
      { OURS_0: 'sk-server', OPENAI_API_KEY: 'sk-codex' },
    );
    await until(() => said().length === 1);
    expect(said()[0]).toMatchObject({ key: 'sk-server', args: odd });
    expect(fs.realpathSync(said()[0]!.cwd as string)).toBe(fs.realpathSync(dir));
    expect(said()[0]!.keys).not.toContain('OURS_0');
    child.stdin.write('hello\n');
    await until(() => said().length === 2);
    expect(said()[1]).toEqual({ line: 'hello' });
    // the server ends when its input closes, and how it ended is passed on
    child.stdin.end();
    expect(await code).toBe(7);
  });

  it('ends the server with itself', async () => {
    const { child, said } = start([dir, '--', process.execPath, script, 'stays'], {});
    await until(() => said().length === 1);
    const pid = said()[0]!.pid as number;
    child.kill();
    const alive = () => {
      try {
        return process.kill(pid, 0);
      } catch {
        return false;
      }
    };
    await until(() => !alive());
  });

  it('says so when the server can’t start', async () => {
    const { code } = start([dir, '--', path.join(dir, 'missing')], {});
    expect(await code).toBe(1);
  });
});
