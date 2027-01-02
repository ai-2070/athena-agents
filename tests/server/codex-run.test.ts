// Codex installed with npm (a codex.cmd shim on Windows) starts a chat, and a failed turn is a failure
// even when Codex said something first.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { clearWhichCache, shimTarget } from '../../server/util.ts';
import { newAgent } from '../../server/library.ts';
import { chats } from '../../server/store.ts';
import { startRun } from '../../server/engines/index.ts';
import type { Chat } from '../../shared/types.ts';

const SCRIPT = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures', 'fake-codex.js');
// what npm writes for a package's command on Windows (cmd-shim)
const npmShim = (rel: string) =>
  `@ECHO off\r\nGOTO start\r\n:find_dp0\r\nSET dp0=%~dp0\r\nEXIT /b\r\n:start\r\nSETLOCAL\r\nCALL :find_dp0\r\n\r\nIF EXIST "%dp0%\\node.exe" (\r\n  SET "_prog=%dp0%\\node.exe"\r\n) ELSE (\r\n  SET "_prog=node"\r\n  SET PATHEXT=%PATHEXT:;.JS;=;%\r\n)\r\n\r\nendLocal & goto #_undefined_# 2>NUL || title %COMSPEC% & "%_prog%"  "%dp0%\\${rel}" %*\r\n`;

let bin = '';
let oldPath = '';
beforeAll(() => {
  bin = fs.mkdtempSync(path.join(os.tmpdir(), 'dash-npm-codex-'));
  const pkg = path.join(bin, 'node_modules', '@openai', 'codex', 'bin');
  fs.mkdirSync(pkg, { recursive: true });
  fs.copyFileSync(SCRIPT, path.join(pkg, 'codex.js'));
  fs.writeFileSync(path.join(bin, 'codex.cmd'), npmShim('node_modules\\@openai\\codex\\bin\\codex.js'));
  fs.writeFileSync(
    path.join(bin, 'codex'),
    `#!/bin/sh\nexec "${process.execPath}" "${path.join(pkg, 'codex.js')}" "$@"\n`,
    { mode: 0o755 },
  );
  // a hermes that no longer has the conversation it is asked to go on with
  const hermes = path.join(pkg, 'hermes.js');
  fs.writeFileSync(
    hermes,
    `process.stdin.resume(); process.stdin.on('end', () => {
      if (process.argv.includes('--resume')) { console.log('Session not found: old'); process.exit(1); }
      console.log(JSON.stringify({ type: 'text', text: 'Hi.', session_id: 'h-1' }));
      console.log(JSON.stringify({ type: 'result', text: 'Hi.', exit_code: 0, session_id: 'h-1' }));
    });`,
  );
  fs.writeFileSync(path.join(bin, 'hermes.cmd'), npmShim('node_modules\\@openai\\codex\\bin\\hermes.js'));
  fs.writeFileSync(path.join(bin, 'hermes'), `#!/bin/sh\nexec "${process.execPath}" "${hermes}" "$@"\n`, {
    mode: 0o755,
  });
  oldPath = process.env.PATH || '';
  process.env.PATH = `${bin}${path.delimiter}${oldPath}`;
  clearWhichCache();
});
afterAll(() => {
  process.env.PATH = oldPath;
  delete process.env.FAKE_CODEX_MODE;
  clearWhichCache();
  fs.rmSync(bin, { recursive: true, force: true });
});

const ask = async () => {
  const agent = newAgent({ name: 'Coder', engine: 'codex', toolGroups: [] });
  const chat = chats.create(agent.id, 'Test');
  await startRun(agent, chat, 'Fix it', { depth: 0 }).promise;
  return chats.get(agent.id, chat.id) as Chat;
};

describe('npm-installed Codex', () => {
  it('reads the package script out of the npm shim', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dash-shim-'));
    try {
      fs.mkdirSync(path.join(dir, 'node_modules', 'x', 'bin'), { recursive: true });
      fs.writeFileSync(path.join(dir, 'node_modules', 'x', 'bin', 'x.js'), '');
      fs.writeFileSync(path.join(dir, 'node.exe'), '');
      fs.writeFileSync(path.join(dir, 'x.cmd'), npmShim('node_modules\\x\\bin\\x.js'));
      expect(shimTarget(path.join(dir, 'x.cmd'))).toEqual({
        command: path.join(dir, 'node.exe'),
        args: [path.join(dir, 'node_modules', 'x', 'bin', 'x.js')],
      });
      // any other .cmd is no shim
      fs.writeFileSync(path.join(dir, 'y.cmd'), '@echo off\r\necho hi\r\n');
      expect(shimTarget(path.join(dir, 'y.cmd'))).toBeNull();
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('starts a chat with its quoted settings whole', async () => {
    delete process.env.FAKE_CODEX_MODE;
    const chat = await ask();
    expect(chat.items.find((i) => i.type === 'error')).toBeUndefined();
    expect(chat.items.findLast((i) => i.type === 'assistant')).toMatchObject({ text: 'quoted:true' });
  });

  it('a turn that failed after saying something is not an answer', async () => {
    process.env.FAKE_CODEX_MODE = 'fail';
    const chat = await ask();
    expect(chat.items.at(-1)).toMatchObject({ type: 'error', text: expect.stringContaining('stream disconnected') });
  });
  it('says its own error, not one of an MCP server about a login', async () => {
    process.env.FAKE_CODEX_MODE = 'limit';
    expect((await ask()).items.at(-1)).toMatchObject({ type: 'error', text: "You've hit your usage limit." });
    process.env.FAKE_CODEX_MODE = 'signedout';
    expect((await ask()).items.at(-1)).toMatchObject({
      type: 'error',
      text: expect.stringContaining('Codex is not signed in'),
    });
  });

  it('starts a new session with the chat so far when Codex no longer has the old one', async () => {
    delete process.env.FAKE_CODEX_MODE;
    const agent = newAgent({ name: 'Coder', engine: 'codex', toolGroups: [] });
    const chat = chats.create(agent.id, 'Test');
    await startRun(agent, chat, 'Fix it', { depth: 0 }).promise;
    expect(chat.sessionId).toBe('th-1');
    // (it says so, or quietly starts another)
    for (const [n, mode] of ['gone', 'other'].entries()) {
      chat.sessionId = 'th-gone';
      process.env.FAKE_CODEX_MODE = mode;
      await startRun(agent, chat, 'And now?', { depth: 0 }).promise;
      expect(chat.items.some((i) => i.type === 'error')).toBe(false);
      const answers = chat.items.filter((i) => i.type === 'assistant');
      expect(answers.map((i) => i.text)).toEqual(Array<string>(n + 2).fill('quoted:true'));
      expect(chat.sessionId).toBe('th-1');
      expect(chat.reseed).toBeUndefined();
    }
  });

  it('so does Hermes', async () => {
    const agent = newAgent({ name: 'Runner', engine: 'hermes', toolGroups: [] });
    const chat = chats.create(agent.id, 'Test');
    await startRun(agent, chat, 'Hello', { depth: 0 }).promise;
    expect(chat.sessionId).toBe('h-1');
    chat.sessionId = 'old';
    await startRun(agent, chat, 'Again', { depth: 0 }).promise;
    expect(chat.items.some((i) => i.type === 'error')).toBe(false);
    expect(chat.sessionId).toBe('h-1');
  });

  it('keeps every task batch outcome in saved MCP results', async () => {
    process.env.FAKE_CODEX_MODE = 'tasks';
    const chat = await ask();
    const results = chat.items.flatMap((i) => (i.type === 'tool' && i.result ? [i.result] : []));
    expect(results).toHaveLength(2);
    for (const text of results) {
      expect(text.length).toBeGreaterThan(20000);
      expect(JSON.parse(text).results).toHaveLength(300);
      expect(JSON.parse(text).results.at(-1)).toMatchObject({ index: 299 });
    }
  });

  it('saves the chat once for tool calls that come together, not once per event', async () => {
    const saves = async (mode: string) => {
      process.env.FAKE_CODEX_MODE = mode;
      const save = vi.spyOn(chats, 'save');
      try {
        const chat = await ask();
        return { chat, count: save.mock.calls.length };
      } finally {
        save.mockRestore();
      }
    };
    const plain = await saves('plain');
    const tools = await saves('tasks');
    expect(tools.chat.items.filter((i) => i.type === 'tool' && i.status === 'done')).toHaveLength(2);
    // four tool events in a row add no saves of their own (they were one save each)
    expect(tools.count).toBe(plain.count);
  });
});
