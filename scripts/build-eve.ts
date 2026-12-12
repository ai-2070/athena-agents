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
// On Windows, Node links packages with junctions, which hold absolute paths into Eve's temporary build folder: gone
// once the build moves to .output. Each link that leaves .output becomes a copy of the same folder inside it.
const inside = (p: string) => !path.relative(output, p).startsWith('..');
const links = (dir: string): string[] =>
  fs.readdirSync(dir, { withFileTypes: true }).flatMap((d) => {
    const p = path.join(dir, d.name);
    return d.isSymbolicLink() ? [p] : d.isDirectory() ? links(p) : [];
  });
for (const link of links(output)) {
  const target = path.resolve(path.dirname(link), fs.readlinkSync(link));
  if (inside(target) && fs.existsSync(target)) continue;
  const at = target.split(path.sep).lastIndexOf('server');
  const local = at < 0 ? '' : path.join(output, ...target.split(path.sep).slice(at));
  if (!local || !fs.existsSync(local) || !inside(local)) throw new Error(`The Eve build left a broken link: ${link}`);
  fs.unlinkSync(link);
  fs.cpSync(local, link, { recursive: true, dereference: true });
}
fs.copyFileSync(path.join(runtime, 'launch.mjs'), path.join(output, 'launch.mjs'));
