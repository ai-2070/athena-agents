// What was said in a Claude Code terminal, read back from the conversation file Claude Code keeps
// (~/.claude/projects/<folder>/<session id>.jsonl), so the agent's chat shows it too.
import fs from 'node:fs';
import path from 'node:path';
import { HOME } from './util.ts';
import type { ChatItem } from '../shared/types.ts';

const SESSION_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The file Claude Code saved a conversation in, once something was said in it. */
export function claudeTranscript(id: string): string | null {
  if (!SESSION_ID.test(id)) return null;
  const projects = path.join(process.env.CLAUDE_CONFIG_DIR || path.join(HOME, '.claude'), 'projects');
  try {
    for (const d of fs.readdirSync(projects)) {
      const file = path.join(projects, d, `${id}.jsonl`);
      if (fs.existsSync(file)) return file;
    }
  } catch {
    /* no conversations yet */
  }
  return null;
}

/** How long a conversation file is now (where what is said next starts). */
export function transcriptSize(id: string): number {
  const file = claudeTranscript(id);
  try {
    return file ? fs.statSync(file).size : 0;
  } catch {
    return 0;
  }
}

/** The whole lines written to a conversation file after `from`, and where the next read starts. */
export function readTranscript(id: string, from: number): { text: string; next: number } {
  const file = claudeTranscript(id);
  if (!file) return { text: '', next: from };
  let fd: number | null = null;
  try {
    fd = fs.openSync(file, 'r');
    const size = fs.fstatSync(fd).size;
    if (size <= from) return { text: '', next: from };
    const buf = Buffer.alloc(size - from);
    fs.readSync(fd, buf, 0, buf.length, from);
    // (a line still being written is left for the next read)
    const end = buf.lastIndexOf(10);
    if (end < 0) return { text: '', next: from };
    return { text: buf.subarray(0, end + 1).toString('utf8'), next: from + end + 1 };
  } catch {
    return { text: '', next: from };
  } finally {
    if (fd !== null) fs.closeSync(fd);
  }
}

interface Block {
  type?: string;
  text?: unknown;
  id?: unknown;
  name?: unknown;
  input?: unknown;
  tool_use_id?: unknown;
  content?: unknown;
  is_error?: unknown;
}
interface Line {
  type?: string;
  isSidechain?: boolean;
  isMeta?: boolean;
  isCompactSummary?: boolean;
  timestamp?: string;
  message?: { content?: unknown };
}

// what Claude Code writes as a user message but nobody typed: slash commands, their output, ! commands, reminders
const NOT_TYPED = /^\s*<(command-|local-command|bash-|system-reminder|user-memory|task-notification)/;
const blocks = (content: unknown): Block[] => (Array.isArray(content) ? (content as Block[]) : []);
const textOf = (content: unknown): string =>
  typeof content === 'string'
    ? content
    : blocks(content)
        .map((b) => (b?.type === 'text' && typeof b.text === 'string' ? b.text : ''))
        .filter(Boolean)
        .join('\n');

/** Adds what a conversation file's lines say to a chat's items: your messages, its answers and the tools it used
 *  (a tool's result finds its call among the items already there). Returns how many items it added. */
export function addTranscript(items: ChatItem[], text: string): number {
  let added = 0;
  // the answer being added to: the lines of one answer come one block at a time
  let answer: Extract<ChatItem, { type: 'assistant' }> | null = null;
  for (const raw of text.split('\n')) {
    if (!raw.trim()) continue;
    let line: Line;
    try {
      line = JSON.parse(raw) as Line;
    } catch {
      continue;
    }
    if ((line.type !== 'user' && line.type !== 'assistant') || line.isSidechain || line.isMeta || line.isCompactSummary)
      continue;
    const ts = Date.parse(line.timestamp || '') || Date.now();
    const content = line.message?.content;
    if (line.type === 'user') {
      for (const b of blocks(content)) {
        if (b?.type !== 'tool_result') continue;
        const tool = items.findLast(
          (i): i is Extract<ChatItem, { type: 'tool' }> => i.type === 'tool' && i.id === b.tool_use_id,
        );
        if (!tool) continue;
        const result = typeof b.content === 'string' ? b.content : textOf(b.content);
        Object.assign(tool, {
          result: result.slice(0, 30000),
          isError: !!b.is_error,
          status: b.is_error ? 'error' : 'done',
        });
      }
      const said = textOf(content).trim();
      if (!said || NOT_TYPED.test(said)) continue;
      answer = null;
      items.push({ type: 'user', text: said, ts });
      added++;
      continue;
    }
    for (const b of blocks(content)) {
      if (b?.type === 'text' && typeof b.text === 'string' && b.text.trim()) {
        if (answer) answer.text += `\n\n${b.text}`;
        else {
          answer = { type: 'assistant', text: b.text, ts };
          items.push(answer);
          added++;
        }
      } else if (b?.type === 'tool_use' && typeof b.id === 'string') {
        answer = null;
        items.push({
          type: 'tool',
          id: b.id,
          name: typeof b.name === 'string' ? b.name : 'tool',
          args: b.input,
          result: null,
          status: 'running',
          ts,
        });
        added++;
      }
    }
  }
  return added;
}
