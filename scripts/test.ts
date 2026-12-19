// Runs the tests with `bun test`: tests/server against throwaway data folders, then tests/web in a simulated DOM.
//   bun run test                                  everything
//   bun run test tests/server/skills.test.ts      some files (any part of their paths)
//   bun run test skills -t "installs"             flags go to `bun test`
//   bun run test:watch tests/web/find.test.tsx    again on every change
// Not plain `bun test`: the two folders need different settings, and the server's tests the Eve build and a share of
// the lock ports. tests/setup.ts, which bunfig.toml loads before every test file, stops a plain run.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import buildEve from '../tests/eve-build.ts';
import { claimRunSlot } from '../tests/lock-ports.ts';

const root = path.resolve(import.meta.dirname, '..');
// Each API test process also owns a Bun worker. Leave CI room for both.
const workers = process.env.CI ? 2 : 4;

const SUITES = [
  // generous, for a busy Windows runner: a file's first run also starts the Eve worker (tests/server/wait.ts)
  { name: 'server', flags: ['--timeout=60000'] },
  { name: 'web', flags: ['--timeout=15000', '--environment=happy-dom'] },
];

// flags whose value is the next argument
const WITH_VALUE = new Set(['-t', '--test-name-pattern', '--reporter', '--reporter-outfile', '--seed']);
const filters: string[] = [];
const flags: string[] = [];
const args = process.argv.slice(2);
for (let i = 0; i < args.length; i++) {
  if (!args[i].startsWith('-')) filters.push(args[i].replaceAll('\\', '/').replace(/^\.\//, ''));
  else if (WITH_VALUE.has(args[i])) flags.push(args[i], args[++i] ?? '');
  else flags.push(args[i]);
}

const runs = SUITES.map((suite) => ({
  ...suite,
  files: fs
    .readdirSync(path.join(root, 'tests', suite.name), { recursive: true, encoding: 'utf8' })
    .map((f) => `./tests/${suite.name}/${f.replaceAll('\\', '/')}`)
    .filter((f) => /\.test\.tsx?$/.test(f) && (!filters.length || filters.some((want) => f.includes(want))))
    .sort(),
})).filter((run) => run.files.length);
if (!runs.length) {
  console.error(`No test files match ${filters.join(' ')}.`);
  process.exit(1);
}

process.chdir(root);
const env: Record<string, string | undefined> = { ...process.env };
let release = async (): Promise<void> => {};
// Each server test file gets a home folder of its own (tests/server/setup.ts). This one is for the processes
// themselves, so that nothing finds yours even before that.
const home = fs.mkdtempSync(path.join(os.tmpdir(), 'dash-test-home-'));
env.HOME = home;
env.USERPROFILE = home;
if (runs.some((run) => run.name === 'server')) {
  buildEve();
  const share = await claimRunSlot();
  release = share.release;
  env.DASH_TEST_LOCK_SLOT = String(share.slot);
}

const running = new Set<Bun.Subprocess>();
const start = async (run: (typeof runs)[number]): Promise<number> => {
  const child = Bun.spawn([process.execPath, 'test', `--parallel=${workers}`, ...run.flags, ...flags, ...run.files], {
    env: { ...env, DASH_TEST_SUITE: run.name },
    stdio: ['inherit', 'inherit', 'inherit'],
  });
  running.add(child);
  const code = await child.exited;
  running.delete(child);
  return code;
};
// Stopped: end the tests too, and still clean up below.
let stopped = false;
for (const signal of ['SIGINT', 'SIGTERM'] as const)
  process.on(signal, () => {
    stopped = true;
    for (const child of running) child.kill(signal);
  });

let failed = 0;
// (a watching run never ends, so then both go at once)
if (flags.includes('--watch')) failed = Math.max(...(await Promise.all(runs.map(start))));
else for (const run of runs) if (!stopped) failed = (await start(run)) || failed;
await release();
fs.rmSync(home, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
process.exit(failed || (stopped ? 130 : 0));
