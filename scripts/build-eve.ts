import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const runtime = path.join(root, 'runtime', 'eve');
if (!Bun.semver.satisfies(Bun.version, '>=1.5.0'))
  throw new Error('Bun 1.5 or newer is required to build the Eve runtime.');
for (let attempt = 0; ; attempt++) {
  const build = Bun.spawn(
    [process.execPath, path.join(root, 'node_modules/eve/bin/eve.js'), 'build', '--profile', '.eve/build-profile.json'],
    {
      cwd: runtime,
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
const entry = path.join(runtime, '.output', 'server', 'index.mjs');
if (!fs.existsSync(entry)) throw new Error('The Eve build did not produce a Bun server.');
fs.copyFileSync(path.join(runtime, 'launch.mjs'), path.join(runtime, '.output', 'launch.mjs'));

// Eve (from 1.12) loads some of its own modules only on first use, through its package's `#` imports. Its build folds
// Eve into the server, where those imports don't exist, so Eve then looks for an `eve` package from the working folder
// (Athena's data folder, which has none). Bun hid that by quietly downloading `eve`, which fails offline or under a
// folder with node_modules, and then every new Eve session fails. Each such module is bundled here instead, and the
// server's package.json maps its `#` import to that file.
const server = path.join(runtime, '.output', 'server');
const lazy = new Set<string>();
for (const file of fs.readdirSync(server, { recursive: true, encoding: 'utf8' })) {
  if (!file.endsWith('.mjs') || file.includes('node_modules')) continue;
  for (const match of fs.readFileSync(path.join(server, file), 'utf8').matchAll(/requireEveInternal\(`([^`]+)`/g))
    lazy.add(match[1]!);
}
const eveSource = path.join(root, 'node_modules', 'eve', 'dist', 'src', 'index.js');
const imports: Record<string, string> = {};
for (const spec of lazy) {
  const name = spec.replace(/[^a-z0-9]+/gi, '-').replace(/-js$/, '');
  const bundled = await Bun.build({
    entrypoints: [Bun.resolveSync(`#${spec}`, eveSource)],
    outdir: path.join(server, 'eve-internal'),
    naming: `${name}.mjs`,
    target: 'bun',
    format: 'esm',
    // the server already carries these (traced into its node_modules)
    external: ['just-bash'],
  });
  if (!bundled.success) throw new Error(`Eve's module ${spec} could not be bundled: ${bundled.logs.join('\n')}`);
  imports[`#${spec}`] = `./eve-internal/${name}.mjs`;
}

// The build also packs the TypeScript compiler (about 30 MB, and the build computer's own, so the wrong one in the
// Intel Mac and Windows Arm apps). Only the `run` package can ask for it, for when it isn't on Bun, which Eve here
// always is. Anything else that asks for it needs a look first.
const packed = path.join(server, 'node_modules');
const usesCompiler = fs
  .readdirSync(server, { recursive: true, withFileTypes: true })
  .filter((entry) => entry.isFile() && /\.[cm]?js$/.test(entry.name))
  .map((entry) => path.relative(server, path.join(entry.parentPath, entry.name)).replaceAll('\\', '/'))
  .filter(
    (file) =>
      !/^node_modules\/@?typescript\//.test(file) &&
      file !== 'node_modules/run/dist/utils/source-cache.js' &&
      /(?:\bfrom|\bimport|\brequire\w*)\s*\(?\s*["'`]typescript["'`/]/.test(
        fs.readFileSync(path.join(server, file), 'utf8'),
      ),
  );
if (usesCompiler.length)
  throw new Error(`Eve now loads the TypeScript compiler, which this build leaves out: ${usesCompiler.join(', ')}`);
for (const name of ['typescript', '@typescript']) fs.rmSync(path.join(packed, name), { recursive: true, force: true });

const manifest = path.join(server, 'package.json');
const { dependencies = {}, ...rest } = JSON.parse(fs.readFileSync(manifest, 'utf8')) as {
  dependencies?: Record<string, string>;
};
const kept = Object.fromEntries(
  Object.entries(dependencies).filter(([name]) => !/^(@typescript\/|typescript$)/.test(name)),
);
fs.writeFileSync(manifest, `${JSON.stringify({ ...rest, dependencies: kept, imports }, null, 2)}\n`);
