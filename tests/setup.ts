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
// React and the menus finish a few things a moment later: let them, before the file's window goes away.
else afterAll(() => new Promise((resolve) => setTimeout(resolve, 20)));
