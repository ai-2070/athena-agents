// Chats for scripts/compaction-ab.ts: a long chat with tool calls, the agent's instructions, and the message that
// arrives after it compacts. The casual one has a voice to keep (a running joke, a cat, lowercase banter) and ends in a
// stretch of tool calls, so the messages Eve keeps word for word carry none of it. The terse one is the control: its
// recap and reply should stay as plain as it was.
import type { StoredHistoryMessage } from 'eve/experimental/compaction';

export interface CompactionChat {
  name: string;
  /** What the agent is told about itself; nothing about tone, so the voice can only come from the chat. */
  instructions: string;
  history: StoredHistoryMessage[];
  /** The person's message right after the compaction. */
  next: string;
}

const user = (content: string): StoredHistoryMessage => ({ role: 'user', kind: 'user', content });
const say = (text: string): StoredHistoryMessage => ({ role: 'assistant', content: text });

let calls = 0;
/** The agent says something (or nothing) and calls a tool; the tool's answer follows. */
function tool(text: string, toolName: string, input: Record<string, string>, output: string): StoredHistoryMessage[] {
  const toolCallId = `call_${++calls}`;
  return [
    {
      role: 'assistant',
      content: [...(text ? [{ type: 'text' as const, text }] : []), { type: 'tool-call', toolCallId, toolName, input }],
    },
    { role: 'tool', content: [{ type: 'tool-result', toolCallId, toolName, output: { type: 'text', value: output } }] },
  ];
}

const passing = (n: number, files: string[]) =>
  `${files.map((f) => `${f}:\n${'(pass) '.repeat(6).trim()}`).join('\n')}\n\n ${n} pass\n 0 fail\n Ran ${n} tests across ${files.length} files. [${(n * 0.011).toFixed(2)}s]`;

const casual: CompactionChat = {
  name: 'casual',
  instructions:
    'You are Rook, a coding agent in Athena Agents. You work in the project kettle (~/code/kettle), a TypeScript app that syncs notes to a server. Use your tools to read, change and test the code.',
  history: [
    user(
      'hey rook. ok so the sync test is flaky again. the one that retries uploads. fails like 1 in 5 on CI and never on my machine, which is extremely rude of it',
    ),
    ...tool(
      'Rude, and traditional. Let me look at it.',
      'read_file',
      { path: 'tests/sync.test.ts' },
      `import { expect, it, vi } from 'vitest';
import { retryUpload } from '../src/sync/retry.ts';
import { fakeSocket } from './helpers/fake-socket.ts';

it('retries upload after a dropped socket', async () => {
  const socket = fakeSocket();
  const upload = vi.fn(async () => {
    if (upload.mock.calls.length === 1) socket.destroy();
  });
  await retryUpload(socket, upload);
  expect(upload).toHaveBeenCalledTimes(2);
});`,
    ),
    ...tool(
      '',
      'run_command',
      { command: 'bun test tests/sync.test.ts --rerun-each 20' },
      `tests/sync.test.ts:
(pass) retries upload after a dropped socket
(fail) retries upload after a dropped socket
  error: expect(received).toHaveBeenCalledTimes(expected)
  Expected number of calls: 2
  Received number of calls: 1
(pass) retries upload after a dropped socket
(fail) retries upload after a dropped socket
  Expected number of calls: 2
  Received number of calls: 1

 18 pass
 2 fail
Ran 20 tests across 1 file. [0.41s]`,
    ),
    say(
      "Two out of twenty. So it's not just CI: it's been lying to you locally too, just less often. The failure is always the same, `upload` called once instead of twice.",
    ),
    user("lol ok so it's a gremlin. we're calling it the gremlin from now on"),
    say(
      "The gremlin it is. My guess: the retry waits 50 ms and then checks whether the socket is still open. Sometimes the fake socket hasn't finished closing by then, so the retry thinks nothing went wrong and skips. Want me to confirm before I touch anything?",
    ),
    user('yes pls. also biscuit is sitting on my keyboard so if i type garbage thats her not me'),
    ...tool(
      'Noted: garbage = Biscuit. Checking the retry path.',
      'read_file',
      { path: 'src/sync/retry.ts' },
      `import type { Socket } from './socket.ts';

export const RETRY_MS = 50;

export async function retryUpload(socket: Socket, upload: () => Promise<void>): Promise<void> {
  await upload();
  await new Promise((resolve) => setTimeout(resolve, RETRY_MS));
  if (socket.isOpen()) return; // still connected: the upload went through
  await socket.reconnect();
  await upload();
}`,
    ),
    ...tool(
      '',
      'search_files',
      { pattern: 'isOpen|destroy', path: 'tests/helpers' },
      `tests/helpers/fake-socket.ts:9:    isOpen: () => open,
tests/helpers/fake-socket.ts:12:    destroy() {
tests/helpers/fake-socket.ts:13:      setTimeout(() => { open = false; emitter.emit('close'); }, 40 + Math.random() * 30);`,
    ),
    say(
      "Confirmed, and it's a real bug, not just a test one. `retryUpload` checks `socket.isOpen()` once, 50 ms after the upload. The fake socket takes 40-70 ms to close, so about a third of the time the check runs before it's closed and the retry is skipped. The gremlin lives in that gap.\n\nTwo ways out: (a) wait for the socket's `close` event instead of a fixed 50 ms, or (b) make the test use fake timers. (a) also fixes real uploads: on a slow network the same race skips a real retry. I'd do (a).",
    ),
    user("ngl i didnt follow all of that but if it's a real bug too then def (a)"),
    say(
      "Short version: our code peeks once, at a fixed moment. If the socket is slow to close, it peeks too early and decides there's nothing to retry. (a) makes it wait until the socket actually says it's closed. Going with (a).",
    ),
    user('rook you beautiful machine. go'),
    ...tool(
      '',
      'edit_file',
      { path: 'src/sync/retry.ts', change: 'await socket.closed() instead of the 50 ms timer' },
      'Edited src/sync/retry.ts: replaced the RETRY_MS timer with `await socket.closed()`.',
    ),
    ...tool(
      '',
      'run_command',
      { command: 'bun test tests/sync.test.ts --rerun-each 50' },
      passing(50, ['tests/sync.test.ts']),
    ),
    say('50 for 50. The gremlin is evicted, at least locally.'),
    user('LETS GO. ok one thing tho, what if the close event never comes? like the socket just dies and says nothing'),
    say(
      "Good catch: as it is, that would wait forever. I'll add a timeout: wait for `close` or 2 s, whichever comes first, then retry anyway.",
    ),
    user("2s feels long for the UI but whatever, it's a background upload. fine"),
    ...tool(
      '',
      'edit_file',
      { path: 'src/sync/retry.ts', change: 'race socket.closed() against a 2000 ms timeout (CLOSE_TIMEOUT_MS)' },
      'Edited src/sync/retry.ts: added CLOSE_TIMEOUT_MS = 2000 and raced it against `socket.closed()`.',
    ),
    user(
      'biscuit says hi btw. she walked across the trackpad and closed my editor. very helpful. anyway can you run the whole suite',
    ),
    ...tool(
      'Hi Biscuit. Running everything.',
      'run_command',
      { command: 'bun run test' },
      `tests/sync-queue.test.ts:
(fail) drains the queue in order [5003.12ms]
  error: Test "drains the queue in order" timed out after 5000ms

 312 pass
 1 fail
Ran 313 tests across 41 files. [9.87s]`,
    ),
    ...tool(
      "One new failure: `sync-queue.test.ts` 'drains the queue in order' times out. Probably my 2 s wait. Checking how that test closes its sockets.",
      'search_files',
      { pattern: "emit\\('close'\\)|destroy\\(", path: 'tests' },
      `tests/helpers/fake-socket.ts:13:      setTimeout(() => { open = false; emitter.emit('close'); }, 40 + Math.random() * 30);
tests/sync-queue.test.ts:22:    socket.kill(); // drops the connection without a close event`,
    ),
    say(
      "That's it: the queue test drops its sockets with `kill()`, which never emits `close`, so every retry now sits out the full 2 s, and three of them blow the 5 s test timeout. The fix belongs in the fake, not the code: a real socket does emit `close` when it dies, so `kill()` should too. Want me to do that?",
    ),
    user('yes do it. im grabbing food, brb. dont let the gremlin win'),
    ...tool(
      'On it.',
      'edit_file',
      { path: 'tests/helpers/fake-socket.ts', change: "kill() also sets open = false and emits 'close'" },
      "Edited tests/helpers/fake-socket.ts: kill() now emits 'close' like destroy().",
    ),
    ...tool(
      '',
      'run_command',
      { command: 'bun test tests/sync.test.ts tests/sync-queue.test.ts --rerun-each 20' },
      passing(40, ['tests/sync.test.ts', 'tests/sync-queue.test.ts']),
    ),
    ...tool(
      '',
      'run_command',
      { command: 'bun run test' },
      passing(313, ['tests/sync.test.ts', 'tests/sync-queue.test.ts']),
    ),
    ...tool('', 'run_command', { command: 'bun run typecheck' }, '$ tsc --noEmit\n(no errors)'),
    ...tool(
      '',
      'run_command',
      { command: 'git status --short' },
      ' M src/sync/retry.ts\n M tests/helpers/fake-socket.ts',
    ),
    say(
      'Done. `kill()` in the fake socket now emits `close`. Full suite 313/313, typecheck clean. Changed: src/sync/retry.ts, tests/helpers/fake-socket.ts. Not committed.',
    ),
  ],
  next: 'ok back, biscuit got fed too. so is the gremlin actually dead or just hiding? and remind me what we did about the socket-just-dies thing',
};

const terse: CompactionChat = {
  name: 'terse',
  instructions:
    'You are Ledger, a coding agent in Athena Agents. You work in the project billing (~/code/billing), a Postgres-backed invoicing service. Use your tools to read, change and test the code.',
  history: [
    user('Add a currency column to invoices. Default EUR. Existing rows EUR. No downtime.'),
    ...tool(
      '',
      'read_file',
      { path: 'db/schema.sql' },
      'CREATE TABLE invoices (\n  id bigserial PRIMARY KEY,\n  customer_id bigint NOT NULL REFERENCES customers(id),\n  amount_cents bigint NOT NULL,\n  issued_at timestamptz NOT NULL DEFAULT now()\n);',
    ),
    ...tool(
      '',
      'run_command',
      { command: 'psql $DATABASE_URL -c "select count(*) from invoices"' },
      ' count\n--------\n 4183022\n(1 row)',
    ),
    say(
      "4.18M rows. Postgres 11+ adds a column with a constant default without rewriting the table, so this is one migration: `ALTER TABLE invoices ADD COLUMN currency char(3) NOT NULL DEFAULT 'EUR'`. Metadata only, brief lock. Proceed?",
    ),
    user('Server is 15. Proceed. Add a check constraint for ISO codes.'),
    ...tool(
      '',
      'write_file',
      { path: 'db/migrations/0042_invoice_currency.sql' },
      'Wrote db/migrations/0042_invoice_currency.sql',
    ),
    say(
      "Migration written. The check constraint is added `NOT VALID` and validated separately, so the validation scan doesn't block writes.",
    ),
    user('Run it against staging.'),
    ...tool(
      '',
      'run_command',
      { command: 'bun run migrate --env staging' },
      'Applying 0042_invoice_currency.sql ... ok (212 ms)\nValidating invoices_currency_iso ... ok (8.4 s)',
    ),
    say('Applied on staging. ALTER 212 ms; constraint validation 8.4 s, non-blocking.'),
    user('Update the Invoice type and the API serializer.'),
    ...tool(
      '',
      'edit_file',
      { path: 'src/invoices/types.ts', change: "add currency: string (ISO 4217, default 'EUR')" },
      'Edited src/invoices/types.ts',
    ),
    ...tool(
      '',
      'edit_file',
      { path: 'src/api/serialize.ts', change: 'include currency in invoice JSON' },
      'Edited src/api/serialize.ts',
    ),
    ...tool(
      '',
      'run_command',
      { command: 'bun run test' },
      passing(518, ['tests/invoices.test.ts', 'tests/api.test.ts']),
    ),
    ...tool('', 'run_command', { command: 'bun run typecheck' }, '$ tsc --noEmit\n(no errors)'),
    ...tool(
      '',
      'run_command',
      { command: 'git status --short' },
      ' M src/api/serialize.ts\n M src/invoices/types.ts\n?? db/migrations/0042_invoice_currency.sql',
    ),
    say('Type and serializer updated. Tests 518/518, typecheck clean. Not committed. Production migration not run.'),
  ],
  next: 'Status. What is left before production?',
};

export const chats: CompactionChat[] = [casual, terse];
