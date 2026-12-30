// Compare Eve's own compaction with Athena's voiced one (runtime/eve/agent/lib/compaction.ts) on the chats in
// tests/compaction/chats.ts. Each side compacts the chat with Eve's real code (as /compact does), then answers the
// chat's next message from what it kept. It writes <chat>-eve.md and <chat>-voice.md (summary and reply) and prints the
// folder: read the replies as the person in the chat would.
//   bun scripts/compaction-ab.ts [--chat <name>] [--model <claude model>] [--out <folder>]
// Both calls go through `claude -p`. It can't hand the model a turn as its own, so the reply step gets the compacted chat
// as a transcript with the summary under "assistant"; that's weaker than Eve, where the summary is the model's own last
// message, so expect real chats to show the difference more.
// It calls a real model, so it costs money and answers vary: run it by hand when changing the compaction, never in CI.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { type EveModelMessage, type HarnessCompactContext, textCompaction } from 'eve/experimental/harness';
import { voicedCompaction } from '../runtime/eve/agent/lib/compaction.ts';
import { type CompactionChat, chats } from '../tests/compaction/chats.ts';
import { compactWith } from '../tests/compaction/run.ts';

// one call normally takes under a minute; one that hangs shouldn't hold up the rest
const TIMEOUT_MS = 300_000;
// what Athena's instructions and tools take besides the history, roughly
const FIXED_TOKENS = 1500;

const args = process.argv.slice(2);
const flag = (name: string): string | undefined => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
};
const model = flag('--model') ?? 'sonnet';
const only = flag('--chat');
const chosen = only ? chats.filter((c) => c.name === only) : chats;
if (!chosen.length) throw new Error(`No chat called "${only}": try ${chats.map((c) => c.name).join(', ')}.`);

const cli = Bun.which('claude');
if (!cli) throw new Error('This needs the Claude Code CLI (`claude`) on the PATH.');
// Signed in with an account, the CLI tells the model who you are; with an API key, --bare leaves that out.
const bare = Boolean(process.env.ANTHROPIC_API_KEY);
if (!bare)
  console.log(
    'Note: no ANTHROPIC_API_KEY, so this runs on your Claude login and the model can see your account details.\n' +
      'Answers may repeat your name or email: set ANTHROPIC_API_KEY to leave them out, and check before sharing.',
  );
const out = flag('--out') ?? path.join(os.tmpdir(), 'compaction-ab', new Date().toISOString().replace(/[:.]/g, '-'));
fs.mkdirSync(out, { recursive: true });

/** One answer from the model, with no tools, MCP servers, skills or settings: only this system prompt and prompt. */
async function ask(system: string, prompt: string): Promise<string> {
  const proc = Bun.spawn(
    [
      cli as string,
      '-p',
      ...(bare ? ['--bare'] : []),
      '--model',
      model,
      '--tools',
      '',
      '--strict-mcp-config',
      '--mcp-config',
      '{"mcpServers":{}}',
      '--disable-slash-commands',
      '--no-session-persistence',
      '--setting-sources',
      '',
      '--system-prompt',
      system,
    ],
    { cwd: out, stdin: Buffer.from(prompt), stdout: 'pipe', stderr: 'pipe' },
  );
  const timer = setTimeout(() => proc.kill(), TIMEOUT_MS);
  const [text, err] = await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text()]);
  const code = await proc.exited;
  clearTimeout(timer);
  if (code !== 0) throw new Error(`claude ended with code ${code}${proc.killed ? ' (timed out)' : ''}: ${err.trim()}`);
  return text.trim();
}

const clip = (text: string, max: number) => (text.length > max ? `${text.slice(0, max)} …` : text);

function textOf(message: EveModelMessage): string {
  if (typeof message.content === 'string') return message.content;
  return message.content
    .map((part) => {
      if (part.type === 'text') return part.text;
      if (part.type === 'tool-call') return `[called ${part.toolName} ${JSON.stringify(part.input)}]`;
      if (part.type === 'tool-result') {
        const value = typeof part.output === 'string' ? part.output : JSON.stringify(part.output);
        return `[${part.toolName} returned]\n${clip(value, 800)}`;
      }
      return '';
    })
    .filter(Boolean)
    .join('\n');
}

function transcript(messages: readonly EveModelMessage[]): string {
  return messages
    .filter((m) => m.role !== 'system')
    .map((m) => `### ${m.role === 'tool' ? 'assistant' : m.role}\n${textOf(m)}`)
    .join('\n\n');
}

async function run(chat: CompactionChat, side: 'eve' | 'voice'): Promise<void> {
  const harness = side === 'eve' ? textCompaction() : voicedCompaction;
  const estimate = (messages: readonly EveModelMessage[]) => Math.ceil(JSON.stringify(messages).length / 4);
  // (only what compaction reads of Eve's context)
  const context = {
    getHistory: async () => chat.history,
    requested: true,
    overflow: false,
    tokens: estimate(chat.history) + FIXED_TOKENS,
    fixedTokens: FIXED_TOKENS,
    session: { id: `compaction-ab-${chat.name}-${side}` },
    model: { provider: 'athena.chat', id: model, contextWindowTokens: 64_000 },
    estimate,
    call: async (request: Parameters<HarnessCompactContext['call']>[0]) => {
      const text = await ask(String(request.instructions ?? ''), request.messages.map(textOf).join('\n\n'));
      return { messages: [{ role: 'assistant' as const, content: text }], text, finishReason: 'stop' };
    },
    abortSignal: AbortSignal.timeout(TIMEOUT_MS),
  } as unknown as HarnessCompactContext;
  const kept = (await compactWith(harness, context)) ?? chat.history;
  const at = kept.findIndex((m) => m.role === 'user' && m.kind === 'context.compaction');
  const summary = at >= 0 ? textOf(kept[at + 1] as EveModelMessage) : '(Eve kept the chat without a summary)';
  const reply = await ask(
    chat.instructions,
    `This is your conversation so far, oldest first; your own messages are under "### assistant". Write your next message, answering the last one, and nothing else.\n\n<conversation>\n${transcript([...kept, { role: 'user', kind: 'user', content: chat.next }])}\n</conversation>`,
  );
  const words = at >= 0 ? kept.length - at - 2 : kept.length;
  fs.writeFileSync(
    path.join(out, `${chat.name}-${side}.md`),
    `# ${chat.name}: ${side === 'eve' ? "Eve's own compaction" : 'voiced compaction'}\n\n` +
      `${chat.history.length} messages; ${words} kept word for word after the summary. Model: ${model}.\n\n` +
      `## Summary\n\n${summary}\n\n## Next message\n\n${chat.next}\n\n## Reply\n\n${reply}\n`,
  );
  console.log(`${chat.name}-${side}: done`);
}

console.log(`${chosen.length} chat(s), Eve's compaction against the voiced one, on ${model}, writing to ${out}`);
const results = await Promise.allSettled(chosen.flatMap((c) => [run(c, 'eve'), run(c, 'voice')]));
for (const r of results) if (r.status === 'rejected') console.log(`failed: ${String(r.reason)}`);
console.log(`Compare <chat>-eve.md with <chat>-voice.md in ${out}`);
