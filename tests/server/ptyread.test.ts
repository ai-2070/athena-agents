// The terminal reader used under Bun on macOS and Linux (server/ptyread.ts): a real terminal's output comes through,
// what is typed reaches the program, and its end is seen. Run here (Node) by forcing it.
import pty from '@lydell/node-pty';
import { describe, expect, it } from 'vitest';
import { withPtyReader } from '../../server/ptyread.ts';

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
