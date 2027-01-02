#!/usr/bin/env node
// Starts an MCP server for Codex with variables that Codex itself must not have under their real names (an OpenAI key
// of the server's would become Codex's own login) and that don't belong on a command line, where any program on this
// computer can read them. Codex passes them on under names of ours; here they get their real ones back.
//   mcp-start <folder> [<name>=<name it came as>…] -- <command> [arguments…]
// Everything else is the server's: its input and output are Codex's own pipes, and it ends with this process.
// (Its own program, started by Codex from the app's folder: it imports nothing of the app's.)
import { spawn } from 'node:child_process';

const [folder, ...rest] = process.argv.slice(2);
const split = rest.indexOf('--');
const [command, ...args] = rest.slice(split + 1);
if (!folder || split < 0 || !command) {
  console.error('mcp-start: no command to start.');
  process.exit(2);
}

const env = { ...process.env };
const given = rest.slice(0, split).map((pair) => {
  const at = pair.lastIndexOf('=');
  const from = pair.slice(at + 1);
  const value = env[from];
  delete env[from];
  return { name: pair.slice(0, at), value };
});
for (const { name, value } of given) {
  // (on Windows a name is the same in any case: two of them, and the wrong one could win)
  if (process.platform === 'win32')
    for (const k of Object.keys(env)) if (k.toLowerCase() === name.toLowerCase()) delete env[k];
  if (value !== undefined) env[name] = value;
}

const child = spawn(command, args, { cwd: folder, env, stdio: 'inherit', windowsHide: true });
for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) process.on(signal, () => child.kill(signal));
child.on('error', (e) => {
  console.error(`${command} didn't start: ${e.message}`);
  process.exit(1);
});
child.on('exit', (code) => process.exit(code ?? 1));
