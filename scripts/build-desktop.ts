// Gets everything the desktop app (src-tauri/) ships with, for one target:
//   src-tauri/app/       the server compiled to machine code, or bundled into a few .js files, the page, skills, the Library,
//                        the native modules (the terminal's, and vector memory's tokenizer and ONNX runtime)
//                        and vector memory's embedding model
//   src-tauri/binaries/  the Bun runtime that runs the server (a Tauri "sidecar")
// Tauri runs this before `tauri dev` and `tauri build`. By hand: bun scripts/build-desktop.ts [--target <triple>]
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import zlib from 'node:zlib';
import { compilesServer, desktopTarget, hostTriple, shasumFor } from './desktop-target.ts';
import { copyModel, fetchModel } from './memory-model.ts';
import type { DesktopTarget } from './desktop-target.ts';

const root = path.resolve(import.meta.dirname, '..');
const tauriDir = path.join(root, 'src-tauri');
const stage = path.join(tauriDir, 'app');
// The downloads (Bun for the target, the native modules, the embedding model) stay between builds. Not under src-tauri/target: `cargo
// clean` empties it, and CI's Rust cache throws away everything in it that Cargo didn't write.
const cache = path.join(tauriDir, '.cache');

function argValue(name: string): string | undefined {
  const i = process.argv.indexOf(name);
  return i > 0 ? process.argv[i + 1] : undefined;
}

function rustHost(): string {
  const r = Bun.spawnSync(['rustc', '-vV'], { stdout: 'pipe', stderr: 'pipe' });
  return hostTriple(r.stdout.toString());
}

function step(what: string): void {
  console.log(`desktop: ${what}`);
}

/** Runs a command and stops the build if it fails. */
function sh(cmd: string[], cwd = root): void {
  const r = Bun.spawnSync(cmd, { cwd, stdout: 'inherit', stderr: 'inherit' });
  if (r.exitCode !== 0) throw new Error(`Failed (${r.exitCode}): ${cmd.join(' ')}`);
}

// ---------- the server ----------
/** Bundles the server; with `compiled`, only what still runs as .js next to the compiled one. */
async function bundleServer(compiled: boolean): Promise<void> {
  const result = await Bun.build({
    // the MCP bridge and the starter of MCP servers with keys are their own entries: agents' CLIs start them as
    // separate processes. So is the PDF reader, with pdf.js inside it: it runs in a thread of its own
    // (server/documents.ts)
    entrypoints: [
      path.join(root, 'server', 'mcp-bridge.ts'),
      path.join(root, 'server', 'mcp-start.ts'),
      ...(compiled ? [] : [path.join(root, 'server', 'index.ts'), path.join(root, 'server', 'pdfworker.ts')]),
    ],
    outdir: path.join(stage, 'server'),
    target: 'bun',
    format: 'esm',
    // keep names readable in error stacks
    minify: { whitespace: true, syntax: true, identifiers: false },
    // native modules: shipped as files in node_modules (copyNativeModules)
    external: ['@lydell/node-pty', 'onnxruntime-node', '@anush008/tokenizers'],
    naming: { entry: '[name].js', chunk: 'chunk-[hash].js', asset: 'asset-[hash].[ext]' },
    define: { 'process.env.NODE_ENV': JSON.stringify('production') },
    throw: false,
  });
  if (!result.success) {
    for (const log of result.logs) console.error(log);
    throw new Error('Could not bundle the server');
  }
  const size = result.outputs.reduce((n, o) => n + o.size, 0);
  step(`server: ${result.outputs.length} files, ${(size / 1024 / 1024).toFixed(1)} MB`);
}

/** Compiles the server with the Bun that ships in the app: no other build of Bun can run the result. */
function compileServer(t: DesktopTarget): void {
  const out = path.join(stage, 'server', 'index.aot');
  sh([
    path.join(tauriDir, 'binaries', `bun-${t.triple}${t.exe}`),
    path.join(root, 'scripts', 'compile-server.ts'),
    out,
  ]);
  step(`server: compiled, ${(fs.statSync(out).size / 1024 / 1024).toFixed(1)} MB`);
}

// ---------- files the server reads from its own folder ----------
function copyDir(from: string, to: string, skip: (name: string) => boolean = () => false): void {
  fs.cpSync(from, to, { recursive: true, filter: (src) => !skip(path.basename(src)) });
}

function copyStatic(): void {
  // source maps only help when debugging the page; leave them out
  copyDir(path.join(root, 'public'), path.join(stage, 'public'), (n) => n.endsWith('.map') || n === '.dist-tmp');
  copyDir(path.join(root, 'skills'), path.join(stage, 'skills'));
  copyDir(path.join(root, 'library'), path.join(stage, 'library'));
  // the terminal's stylesheet is served straight from node_modules (VENDOR in server/index.ts)
  const css = path.join('node_modules', '@xterm', 'xterm', 'css', 'xterm.css');
  fs.mkdirSync(path.dirname(path.join(stage, css)), { recursive: true });
  fs.copyFileSync(path.join(root, css), path.join(stage, css));
  // the scene look: the helper and the starter scene, and three.js with its addons for scenes to import
  // (server/scene/serve.ts serves them straight from these folders)
  copyDir(path.join(root, 'scene'), path.join(stage, 'scene'));
  const three = path.join('node_modules', 'three');
  for (const f of ['three.module.js', 'three.core.js', 'three.webgpu.js', 'three.tsl.js']) {
    fs.mkdirSync(path.join(stage, three, 'build'), { recursive: true });
    fs.copyFileSync(path.join(root, three, 'build', f), path.join(stage, three, 'build', f));
  }
  copyDir(path.join(root, three, 'examples', 'jsm'), path.join(stage, three, 'examples', 'jsm'));
  fs.copyFileSync(path.join(root, three, 'LICENSE'), path.join(stage, three, 'LICENSE'));
  const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')) as { name: string; version: string };
  fs.writeFileSync(
    path.join(stage, 'package.json'),
    JSON.stringify({ name: pkg.name, version: pkg.version, private: true, type: 'module' }, null, 2) + '\n',
  );
}

// The tokenizer's platform package for a target, if it has one (none for Windows on ARM: vector memory searches by
// keyword only there, and the ONNX runtime isn't shipped either).
function tokenizerPackage(t: DesktopTarget): string | null {
  if (t.os === 'darwin') return 'tokenizers-darwin-universal';
  if (t.os === 'linux') return `tokenizers-linux-${t.cpu}-gnu`;
  return t.cpu === 'x64' ? 'tokenizers-win32-x64-msvc' : null;
}

// The native modules come from an install for the target's OS and CPU, checked against bun.lock: node-pty for the
// terminal, and the tokenizer and ONNX runtime for vector memory's embeddings (only the target's binaries).
function copyNativeModules(t: DesktopTarget): void {
  const lock = fs.readFileSync(path.join(root, 'bun.lock'));
  const key = crypto.createHash('sha256').update(lock).digest('hex').slice(0, 12);
  const dir = path.join(cache, `deps-${t.os}-${t.cpu}-${key}`);
  const platformPkg = path.join('node_modules', '@lydell', `node-pty-${t.os}-${t.cpu}`);
  if (!fs.existsSync(path.join(dir, platformPkg))) {
    step(`installing the native modules for ${t.os}-${t.cpu}`);
    fs.rmSync(dir, { recursive: true, force: true });
    fs.mkdirSync(dir, { recursive: true });
    fs.copyFileSync(path.join(root, 'package.json'), path.join(dir, 'package.json'));
    fs.copyFileSync(path.join(root, 'bun.lock'), path.join(dir, 'bun.lock'));
    // (bun.lock names any patches; there may be none)
    if (fs.existsSync(path.join(root, 'patches'))) copyDir(path.join(root, 'patches'), path.join(dir, 'patches'));
    copyDir(path.join(root, 'runtime', 'eve-world'), path.join(dir, 'runtime', 'eve-world'));
    sh(
      [
        process.execPath,
        'install',
        '--frozen-lockfile',
        '--production',
        '--ignore-scripts',
        '--linker=hoisted',
        `--os=${t.os}`,
        `--cpu=${t.cpu}`,
      ],
      dir,
    );
  }
  const copy = (p: string, skip: (name: string) => boolean = (n) => n.endsWith('.pdb')) => {
    if (!fs.existsSync(path.join(dir, p))) throw new Error(`Missing ${p} after install`);
    // (cpSync keeps file modes, so node-pty's spawn-helper stays executable on macOS and Linux)
    copyDir(path.join(dir, p), path.join(stage, p), skip);
  };
  for (const p of [path.join('node_modules', '@lydell', 'node-pty'), platformPkg]) copy(p);
  const tokenizer = tokenizerPackage(t);
  if (!tokenizer) {
    step(`vector memory: no tokenizer build for ${t.os}-${t.cpu}, so it searches by keyword only`);
    return;
  }
  copy(path.join('node_modules', '@anush008', 'tokenizers'), (n) => ['src', 'Cargo.toml', 'build.rs'].includes(n));
  copy(path.join('node_modules', '@anush008', tokenizer));
  copy(path.join('node_modules', 'onnxruntime-common'));
  // onnxruntime-node carries every platform's binaries (about 200 MB): only its code and this target's go along
  const ort = path.join('node_modules', 'onnxruntime-node');
  for (const f of ['package.json', 'dist', path.join('bin', 'napi-v3', t.os, t.cpu)]) copy(path.join(ort, f));
}

// The embedding model, fetched once at its pinned revision and checked (scripts/memory-model.ts). Not where the
// target has no tokenizer: nothing there could read it.
async function copyEmbeddingModel(t: DesktopTarget): Promise<void> {
  if (!tokenizerPackage(t)) return;
  const from = await fetchModel(path.join(cache, 'models'));
  copyModel(from, path.join(stage, 'models'));
}

// ---------- the Bun runtime ----------
/** One file out of a .zip (Bun's releases are plain zips: no zip64, deflate or stored). */
function unzipOne(zip: Buffer, wanted: (name: string) => boolean): Buffer {
  let eocd = zip.length - 22;
  while (eocd >= 0 && zip.readUInt32LE(eocd) !== 0x06054b50) eocd--;
  if (eocd < 0) throw new Error('Not a zip file');
  const count = zip.readUInt16LE(eocd + 10);
  let p = zip.readUInt32LE(eocd + 16);
  for (let i = 0; i < count; i++) {
    if (zip.readUInt32LE(p) !== 0x02014b50) throw new Error('Broken zip directory');
    const method = zip.readUInt16LE(p + 10);
    const size = zip.readUInt32LE(p + 20);
    const nameLen = zip.readUInt16LE(p + 28);
    const local = zip.readUInt32LE(p + 42);
    const name = zip.toString('utf8', p + 46, p + 46 + nameLen);
    p += 46 + nameLen + zip.readUInt16LE(p + 30) + zip.readUInt16LE(p + 32);
    if (!wanted(name)) continue;
    const start = local + 30 + zip.readUInt16LE(local + 26) + zip.readUInt16LE(local + 28);
    const data = zip.subarray(start, start + size);
    if (method === 0) return Buffer.from(data);
    if (method === 8) return zlib.inflateRawSync(data);
    throw new Error(`Unsupported zip compression (${method})`);
  }
  throw new Error('File not found in zip');
}

async function download(url: string): Promise<Buffer> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Download failed (${res.status}): ${url}`);
  return Buffer.from(await res.arrayBuffer());
}

// The same Bun version that runs this script, for the target, checked against Bun's SHASUMS256.txt.
async function bunRuntime(t: DesktopTarget, host: string): Promise<void> {
  const out = path.join(tauriDir, 'binaries', `bun-${t.triple}${t.exe}`);
  const cached = path.join(cache, `bun-${Bun.version}-${t.bunAsset}${t.exe}`);
  if (!fs.existsSync(cached)) {
    const base = `https://github.com/oven-sh/bun/releases/download/bun-v${Bun.version}`;
    try {
      step(`downloading Bun ${Bun.version} (${t.bunAsset})`);
      const [zip, sums] = await Promise.all([
        download(`${base}/${t.bunAsset}.zip`),
        download(`${base}/SHASUMS256.txt`),
      ]);
      const want = shasumFor(sums.toString('utf8'), `${t.bunAsset}.zip`);
      const got = crypto.createHash('sha256').update(zip).digest('hex');
      if (!want || want !== got) throw new Error(`Checksum mismatch for ${t.bunAsset}.zip`);
      fs.mkdirSync(cache, { recursive: true });
      fs.writeFileSync(
        cached + '.part',
        unzipOne(zip, (n) => n === `${t.bunAsset}/bun${t.exe}`),
      );
      fs.renameSync(cached + '.part', cached);
    } catch (e) {
      // offline: building for this machine can still use the Bun that is running now
      if (t.triple !== host) throw e;
      console.warn(`desktop: ${e instanceof Error ? e.message : String(e)}; using this machine's Bun instead`);
      fs.mkdirSync(path.dirname(out), { recursive: true });
      fs.copyFileSync(process.execPath, out);
      return;
    }
  }
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.copyFileSync(cached, out);
  if (t.exe === '') fs.chmodSync(out, 0o755);
}

// ---------- main ----------
const host = rustHost();
// Tauri passes the target it builds for (it differs from the host when cross-compiling)
const target = desktopTarget(argValue('--target') || process.env.TAURI_ENV_TARGET_TRIPLE || host);
const started = performance.now();
step(`building for ${target.triple}`);

// (--clean: no chunks of earlier builds in the app)
sh([process.execPath, path.join(root, 'scripts', 'build-web.ts'), '--clean']);
fs.rmSync(stage, { recursive: true, force: true });
fs.mkdirSync(stage, { recursive: true });
const compiled = compilesServer(target, host);
await bundleServer(compiled);
copyStatic();
copyNativeModules(target);
await copyEmbeddingModel(target);
await bunRuntime(target, host);
if (compiled) compileServer(target);
sh([process.execPath, path.join(root, 'scripts/build-eve.ts')]);
copyDir(path.join(root, 'runtime/eve/.output'), path.join(stage, 'runtime/eve'));
copyDir(path.join(root, 'runtime/eve/.eve/sandbox-cache'), path.join(stage, 'runtime/eve-sandbox-cache'));
step(`ready in ${((performance.now() - started) / 1000).toFixed(1)} s → src-tauri/app, src-tauri/binaries`);
