import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const runtime = path.join(root, 'runtime', 'eve');
if (!Bun.semver.satisfies(Bun.version, '>=1.4.0'))
  throw new Error('Bun 1.4 or newer is required to build the Eve runtime.');
// Since Eve 1.11.0 its build tool refuses to run on Bun, so it runs on Node. The server it makes still runs on Bun.
const node = Bun.which('node');
if (!node) throw new Error('Node.js 24 or newer is required to build the Eve runtime. Install it from nodejs.org.');
for (let attempt = 0; ; attempt++) {
  const build = Bun.spawn(
    [node, path.join(root, 'node_modules/eve/bin/eve.js'), 'build', '--profile', '.eve/build-profile.json'],
    {
      cwd: runtime,
      env: { ...process.env, NITRO_PRESET: 'bun' },
      stdout: 'pipe',
      stderr: 'pipe',
    },
  );
  const [code, stdout, stderr] = await Promise.all([
    build.exited,
    new Response(build.stdout).text(),
    new Response(build.stderr).text(),
  ]);
  // Windows file scanners can hold a newly traced file briefly.
  if (code && process.platform === 'win32' && attempt < 2 && /EBUSY|EPERM/.test(stdout + stderr)) {
    await Bun.sleep(500 * (attempt + 1));
    continue;
  }
  process.stdout.write(stdout);
  process.stderr.write(stderr);
  if (code) throw new Error('The Eve runtime build failed.');
  break;
}
const output = path.join(runtime, '.output');
const entry = path.join(output, 'server', 'index.mjs');
const built = JSON.parse(fs.readFileSync(path.join(output, 'nitro.json'), 'utf8')) as { preset?: string };
if (!fs.existsSync(entry) || built.preset !== 'bun') throw new Error('The Eve build did not produce a Bun server.');
fs.copyFileSync(path.join(runtime, 'launch.mjs'), path.join(output, 'launch.mjs'));
