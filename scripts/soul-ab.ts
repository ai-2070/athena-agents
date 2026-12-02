// Try a library agent's soul against an older version of it, on its test tasks in tests/souls/<group>/<agent>.md.
//   bun scripts/soul-ab.ts <agent> [--against <git ref>] [--task <n>] [--out <folder>]
// Each task runs through `claude -p` twice (the soul in the working tree, and the soul at --against, HEAD by default),
// framed as the dashboard frames a hired library agent and with no tools, so the two can be compared fairly.
// It writes old-<n>.md and new-<n>.md and prints the folder: read them as the person who'd get the work would.
// It calls a real model, so it costs money and answers vary: run it by hand when changing a soul, never in CI.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { LIBRARY_ROLE_LINE } from '../shared/library.ts';

const ROOT = path.resolve(import.meta.dir, '..');
const LIBRARY = path.join(ROOT, 'library', 'athena-agents');
// a run normally takes a minute or two; one that hangs shouldn't hold up the rest
const TIMEOUT_MS = 300_000;

const args = process.argv.slice(2);
const flag = (name: string): string | undefined => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
};
const agent = args.find((a, i) => !a.startsWith('--') && !args[i - 1]?.startsWith('--'));
if (!agent) {
  console.log('Usage: bun scripts/soul-ab.ts <agent> [--against <git ref>] [--task <n>] [--out <folder>]');
  process.exit(1);
}
const against = flag('--against') ?? 'HEAD';
const only = flag('--task');

const group = fs.readdirSync(LIBRARY).find((g) => fs.existsSync(path.join(LIBRARY, g, `${agent}.md`)));
if (!group) throw new Error(`No library agent called "${agent}" in library/athena-agents.`);
const soulPath = path.join(LIBRARY, group, `${agent}.md`);
const tasksPath = path.join(ROOT, 'tests', 'souls', group, `${agent}.md`);
if (!fs.existsSync(tasksPath)) throw new Error(`No test tasks yet: write tests/souls/${group}/${agent}.md first.`);

// each task is the fenced block under a "## Task <n>" heading
const tasks = [
  ...fs.readFileSync(tasksPath, 'utf8').matchAll(/^## Task (\d+)\s*\n+(`{3,})text\n([\s\S]*?)\n\2\s*$/gm),
].map((m) => ({ n: m[1], text: m[3] }));
if (!tasks.length) throw new Error(`No "## Task <n>" blocks in ${path.relative(ROOT, tasksPath)}.`);

const git = Bun.spawnSync(['git', 'show', `${against}:library/athena-agents/${group}/${agent}.md`], { cwd: ROOT });
if (git.exitCode !== 0) throw new Error(`Couldn't read the soul at ${against}: ${git.stderr.toString().trim()}`);
const souls = { old: git.stdout.toString(), new: fs.readFileSync(soulPath, 'utf8') };

/** What a hired library agent is told about itself, without the dashboard's tools and context. */
function systemPrompt(soul: string): string {
  const parts = soul.split(/^---\s*$/m);
  const front = parts[1] ?? '';
  const body = parts.slice(2).join('---').trim();
  const field = (key: string) => front.match(new RegExp(`^${key}:\\s*(.+)$`, 'm'))?.[1]?.trim() ?? '';
  const specialty = field('specialty');
  return [`You are ${field('name')}${specialty ? `, ${specialty}` : ''}.`, body, LIBRARY_ROLE_LINE].join('\n');
}

const claude = Bun.which('claude');
if (!claude) throw new Error('This needs the Claude Code CLI (`claude`) on the PATH.');
// Signed in with an account, the CLI tells the model who you are (name, email), and answers can repeat it. With an API
// key, --bare leaves that out (and hooks, memory and CLAUDE.md), so the run sees only the soul and the task.
const bare = Boolean(process.env.ANTHROPIC_API_KEY);
if (!bare)
  console.log(
    'Note: no ANTHROPIC_API_KEY, so this runs on your Claude login and the model can see your account details.\n' +
      'Answers may repeat your name or email: set ANTHROPIC_API_KEY to leave them out, and check before sharing.',
  );
const out =
  flag('--out') ?? path.join(os.tmpdir(), 'soul-ab', `${agent}-${new Date().toISOString().replace(/[:.]/g, '-')}`);
fs.mkdirSync(out, { recursive: true });

async function run(which: 'old' | 'new', task: { n: string; text: string }): Promise<void> {
  const file = path.join(out, `${which}-${task.n}.md`);
  const proc = Bun.spawn(
    [
      claude as string,
      '-p',
      ...(bare ? ['--bare'] : []),
      '--tools',
      '',
      '--no-session-persistence',
      '--setting-sources',
      '',
      '--system-prompt',
      systemPrompt(souls[which]),
      task.text,
    ],
    { cwd: out, stdin: 'ignore', stdout: 'pipe', stderr: 'pipe' },
  );
  const timer = setTimeout(() => proc.kill(), TIMEOUT_MS);
  const [text, err] = await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text()]);
  const code = await proc.exited;
  clearTimeout(timer);
  const note =
    code === 0 ? '' : `\n\n[soul-ab: ended with code ${code}${proc.killed ? ', timed out' : ''}; rerun it] ${err}`;
  fs.writeFileSync(file, text + note);
  console.log(`${which}-${task.n}: ${code === 0 ? 'done' : 'failed'}`);
}

const chosen = only ? tasks.filter((t) => t.n === only) : tasks;
console.log(`${agent}: ${chosen.length} task(s), the working tree against ${against}, writing to ${out}`);
await Promise.all(chosen.flatMap((t) => [run('old', t), run('new', t)]));
console.log(`Compare old-<n>.md with new-<n>.md in ${out}`);
