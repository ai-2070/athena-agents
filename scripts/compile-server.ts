// Compiles the desktop app's server to machine code (https://bun.com/docs/compiler/aot): it starts faster and uses
// less memory than the bundled .js. Only the program: the Bun the app ships runs it, as it runs Eve and the MCP bridge.
//   <the app's bun> scripts/compile-server.ts <outfile>
// build-desktop.ts starts this with the Bun that goes into the app, because no other build of Bun can run the result.
import path from 'node:path';
import type { BunPlugin } from 'bun';

const root = path.resolve(import.meta.dirname, '..');
const outfile = process.argv[2];
if (!outfile) throw new Error('Usage: bun scripts/compile-server.ts <outfile>');

// Native modules stay files in the app's node_modules (copyNativeModules in build-desktop.ts). They load from there by
// whole path: left `external`, Bun would look from the working folder, the data folder, which agents can write to.
const nativeModules: BunPlugin = {
  name: 'native-modules',
  setup(build) {
    build.onResolve({ filter: /^(@lydell\/node-pty|onnxruntime-node|@anush008\/tokenizers)$/ }, ({ path: name }) => ({
      path: name,
      namespace: 'native',
    }));
    build.onLoad({ filter: /.*/, namespace: 'native' }, ({ path: name }) => ({
      contents: `const at = process.argv[process.argv.indexOf('--app') + 1];
module.exports = require('node:module').createRequire(require('node:path').resolve(at, 'package.json'))(${JSON.stringify(name)});`,
      loader: 'js',
    }));
  },
};

const result = await Bun.build({
  // the PDF reader runs in a thread of its own (server/documents.ts)
  entrypoints: [path.join(root, 'server', 'index.ts'), path.join(root, 'server', 'pdfworker.ts')],
  root,
  target: 'bun',
  plugins: [nativeModules],
  compile: { outfile, aot: true, runtime: false, aotAllowCodeFromDisk: true },
  throw: false,
});
if (!result.success) {
  for (const log of result.logs) console.error(log);
  process.exit(1);
}
