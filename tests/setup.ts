// Loaded before every test file (bunfig.toml): the suite's own setup, picked by scripts/test.ts.
import { afterAll, expect } from 'vitest';

const suite = process.env.DASH_TEST_SUITE;
// Without the server's setup, its tests would read and change your real data/ and home folder.
if (suite !== 'server' && suite !== 'web') throw new Error('Run the tests with `bun run test`, not `bun test`.');

// Waits are generous, for a busy Windows runner: they end as soon as the check passes.
const timeout = suite === 'server' ? 30_000 : 10_000;
const poll = expect.poll;
expect.poll = ((fn, options) => poll(fn, { timeout, ...options })) as typeof poll;

if (suite === 'server') await import('./server/setup.ts');
// A toast's timer would fire after the file's window goes away. React and the menus finish a few things a
// moment later: let them, before it does.
else
  afterAll(async () => {
    // (by name: this file is also type-checked with the server, which has no JSX)
    const overlays: string = '../web/ui/overlays.tsx';
    const { closeToasts } = (await import(overlays)) as { closeToasts: () => void };
    closeToasts();
    await new Promise((resolve) => setTimeout(resolve, 20));
  });
