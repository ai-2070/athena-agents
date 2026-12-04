// The terminal reader used under Bun on macOS and Linux (server/ptyread.ts): a real terminal's output comes through,
// what is typed reaches the program, and its end is seen. Run here (Node) by forcing it.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import pty from '@lydell/node-pty';
import type { IPty } from '@lydell/node-pty';
import { describe, expect, it } from 'vitest';
import { RetryingFdReader, withPtyReader } from '../../server/ptyread.ts';

const open = (fd: number) => {
  try {
    fs.fstatSync(fd);
    return true;
  } catch {
    return false;
  }
};
const start = (script: string) =>
  withPtyReader(
    () =>
      pty.spawn('/bin/sh', ['-c', script], {
        name: 'xterm-256color',
        cols: 80,
        rows: 24,
        cwd: process.cwd(),
        env: process.env as Record<string, string>,
      }),
    true,
  );
const ended = (p: IPty) => new Promise<void>((resolve) => p.onExit(() => resolve()));
// (node-pty's terminal has its descriptor as fd; the IPty type leaves it out)
const fdOf = (p: IPty) => (p as unknown as { fd: number }).fd;
const until = async (ok: () => boolean) => {
  for (let i = 0; i < 100 && !ok(); i++) await new Promise((r) => setTimeout(r, 20));
};

describe.skipIf(process.platform === 'win32')('withPtyReader()', () => {
  it('reads a terminal that has nothing yet, takes input and sees the program end', async () => {
    const p = withPtyReader(
      () =>
        pty.spawn('/bin/sh', ['-c', 'sleep 0.1; echo ready; read x; echo got $x'], {
          name: 'xterm-256color',
          cols: 80,
          rows: 24,
          cwd: process.cwd(),
          env: process.env as Record<string, string>,
        }),
      true,
    );
    let out = '';
    const exited = new Promise<number>((resolve) => p.onExit((e) => resolve(e.exitCode)));
    p.onData((d) => {
      out += d;
      if (out.includes('ready') && !out.includes('abc')) p.write('abc\r');
    });
    expect(await exited).toBe(0);
    expect(out).toContain('got abc');
  });
});

describe.skipIf(process.platform === 'win32')('a terminal read under Bun', () => {
  it("closes the terminal's descriptor once its program has ended", async () => {
    const p = start('echo bye');
    const fd = fdOf(p);
    expect(open(fd)).toBe(true);
    await ended(p);
    await until(() => !open(fd));
    expect(open(fd)).toBe(false);
  });

  it('closes it when the program is ended from outside too', async () => {
    const p = start('sleep 30');
    const fd = fdOf(p);
    const gone = ended(p);
    p.kill();
    await gone;
    await until(() => !open(fd));
    expect(open(fd)).toBe(false);
  });
});

describe('RetryingFdReader', () => {
  const fileFd = (text: string) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dash-ptyread-'));
    fs.writeFileSync(path.join(dir, 'out.txt'), text);
    return { fd: fs.openSync(path.join(dir, 'out.txt'), 'r'), dir };
  };

  it('reads to the end and then closes what it read', async () => {
    const { fd, dir } = fileFd('hello');
    const r = new RetryingFdReader(fd);
    let got = '';
    r.on('data', (d: Buffer) => (got += d.toString()));
    await new Promise((resolve) => r.on('close', resolve));
    expect(got).toBe('hello');
    expect(open(fd)).toBe(false);
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('closes it once when destroyed before reading, even destroyed twice', async () => {
    const { fd, dir } = fileFd('');
    const r = new RetryingFdReader(fd);
    const closed = new Promise((resolve) => r.on('close', resolve));
    r.destroy();
    r.destroy();
    await closed;
    expect(open(fd)).toBe(false);
    fs.rmSync(dir, { recursive: true, force: true });
  });
});
