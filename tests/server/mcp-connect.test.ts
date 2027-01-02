// Connecting to MCP servers: what a local one printed goes with its errors, progress reports keep a slow
// request alive (up to a limit), and a link that wants a key says so instead of trying the older way.
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import * as mcp from '../../server/mcp.ts';
import { gatherTools, TOOL_WAIT } from '../../server/apitools.ts';
import { newAgent } from '../../server/library.ts';
import { closeServer, until } from './wait.ts';

// A tiny stdio MCP server: "crash" prints and quits, "progress" reports progress while it works, "quiet" doesn't.
const FAKE = `
const mode = process.argv[2];
if (process.env.PID_FILE) require('fs').writeFileSync(process.env.PID_FILE, String(process.pid));
// (one that goes on when its input closes)
if (process.env.STAYS) setInterval(() => {}, 1000);
if (process.env.COUNT_FILE) require('fs').appendFileSync(process.env.COUNT_FILE, 'x');
if (mode === 'slowcrash') setTimeout(() => process.exit(1), 400);
if (mode === 'crash') {
  process.stderr.write('starting up\\nError: the key sk-secret-123 was refused\\n');
  process.exit(1);
}
const send = (m) => process.stdout.write(JSON.stringify(m) + '\\n');
require('readline').createInterface({ input: process.stdin }).on('line', (line) => {
  const m = JSON.parse(line);
  if (m.method === 'initialize' && (mode === 'slowcrash' || mode === 'mute')) return;
  if (m.method === 'initialize') send({ jsonrpc: '2.0', id: m.id, result: { protocolVersion: m.params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 'fake', version: '1' } } });
  else if (mode === 'paged' && m.method === 'tools/list')
    send({ jsonrpc: '2.0', id: m.id, result: m.params && m.params.cursor === 'p2'
      ? { tools: [{ name: 'second', inputSchema: { type: 'object' } }] }
      : { tools: [{ name: 'first', inputSchema: { type: 'object' } }], nextCursor: 'p2' } });
  else if (mode === 'refuse' && m.method === 'tools/call') send({ jsonrpc: '2.0', id: m.id, error: { code: -32602, message: 'Invalid arguments' } });
  else if (mode === 'die' && m.method === 'tools/call') process.exit(1);
  else if (m.method === 'tools/list' || m.method === 'tools/call') {
    const token = m.params && m.params._meta && m.params._meta.progressToken;
    let n = 0;
    const tick = setInterval(() => mode === 'progress' && token !== undefined && send({ jsonrpc: '2.0', method: 'notifications/progress', params: { progressToken: token, progress: ++n } }), 80);
    setTimeout(() => {
      clearInterval(tick);
      send({ jsonrpc: '2.0', id: m.id, result: m.method === 'tools/list' ? { tools: [{ name: 'slow', inputSchema: { type: 'object' } }] } : { content: [{ type: 'text', text: 'done' }] } });
    }, 700);
  }
});
`;

let dir = '';
let script = '';
const was = { ...mcp.TIMEOUTS };
const local = (name: string, mode: string, env: Record<string, string> = {}) =>
  mcp.saveServer(name, { type: 'stdio', command: process.execPath, args: [script, mode], env });

beforeAll(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mcp-fake-'));
  script = path.join(dir, 'fake.cjs');
  fs.writeFileSync(script, FAKE);
});
afterEach(async () => {
  Object.assign(mcp.TIMEOUTS, was);
  for (const n of Object.keys(mcp.listServers())) {
    await mcp.disconnect(n);
    mcp.removeServer(n);
  }
});
afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));

describe('a long tool list', () => {
  it('comes in pages, and every page is read', async () => {
    local('paged', 'paged');
    expect((await mcp.listTools('paged')).map((t) => t.name)).toEqual(['first', 'second']);
  });
});

describe('a connection that fails after it was replaced', () => {
  it('leaves the new one in place', async () => {
    const count = path.join(dir, `starts-${Date.now()}.txt`);
    local('flip', 'slowcrash', { COUNT_FILE: count });
    const first = mcp.listTools('flip').then(
      () => null,
      (e: unknown) => e,
    );
    await new Promise((r) => setTimeout(r, 100));
    // its settings change meanwhile: the old connection is let go and a new one starts
    await mcp.disconnect('flip');
    local('flip', 'paged', { COUNT_FILE: count });
    expect((await mcp.listTools('flip')).map((t) => t.name)).toEqual(['first', 'second']);
    expect(await first).toBeInstanceOf(Error);
    // the new connection is still the one used: nothing starts a third
    await mcp.listTools('flip', { test: false });
    await mcp.callTool('flip', 'first', {}).catch(() => {});
    expect(fs.readFileSync(count, 'utf8')).toBe('xx');
  });
});

describe('a local server that fails', () => {
  it('says what it printed, with its key hidden', async () => {
    local('broken', 'crash', { API_KEY: 'sk-secret-123' });
    const err = await mcp.testServer('broken').then(
      () => null,
      (e: unknown) => e as Error,
    );
    expect(err?.message).toContain('Couldn\'t start MCP server "broken"');
    expect(err?.message).toContain(`${mcp.OUTPUT_MARK}starting up\nError: the key ${mcp.HIDDEN} was refused`);
    expect(err?.message).not.toContain('sk-secret-123');
    expect(mcp.serverOutput('broken')).toContain('was refused');
  });
});

describe('slow requests', () => {
  it('keep going while the server reports progress', async () => {
    Object.assign(mcp.TIMEOUTS, { list: 300, listMax: 5000, call: 300, callMax: 5000 });
    local('slow', 'progress');
    expect((await mcp.listTools('slow')).map((t) => t.name)).toEqual(['slow']);
    expect((await mcp.callTool('slow', 'slow')).text).toBe('done');
  });

  it('give up when the server goes quiet', async () => {
    Object.assign(mcp.TIMEOUTS, { list: 300, listMax: 5000 });
    local('quiet', 'quiet');
    await expect(mcp.listTools('quiet')).rejects.toThrow(/quiet listing its tools took too long: no word from it/);
  });

  it('give up at the overall limit, progress or not', async () => {
    Object.assign(mcp.TIMEOUTS, { call: 300, callMax: 250 });
    local('slow', 'progress');
    await expect(mcp.callTool('slow', 'slow')).rejects.toThrow(
      /slow\.slow took too long: it went on for over .* in all/,
    );
  });
});

describe('a call that fails', () => {
  it('says whether its outcome is known', async () => {
    Object.assign(mcp.TIMEOUTS, { call: 300, callMax: 5000 });
    for (const mode of ['refuse', 'die', 'quiet', 'crash']) local(mode, mode);
    const fails = (name: string) =>
      mcp.callTool(name, 'slow').then(
        () => null,
        (e: unknown) => e,
      );
    // its server said no, or it never started
    expect(await fails('refuse')).toBeInstanceOf(mcp.CallRefused);
    expect(String(await fails('refuse'))).toContain('Invalid arguments');
    expect(await fails('crash')).toBeInstanceOf(mcp.CallRefused);
    // it went away in the middle, or never answered
    for (const name of ['die', 'quiet']) {
      const e = await fails(name);
      expect(e, name).toBeInstanceOf(Error);
      expect(e, name).not.toBeInstanceOf(mcp.CallRefused);
    }
  });
});

const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};
const pidIn = async (file: string) => {
  await until(() => fs.existsSync(file) && !!fs.readFileSync(file, 'utf8'));
  return Number(fs.readFileSync(file, 'utf8'));
};

describe("a local server's process", () => {
  it('ends with its connection, also under a wrapper', async () => {
    const pidFile = path.join(dir, 'wrapped.pid');
    let command = process.execPath;
    let args = [script, 'paged'];
    if (process.platform === 'win32') {
      command = path.join(dir, 'wrapped.cmd');
      args = [];
      fs.writeFileSync(command, `@echo off\r\n"${process.execPath}" "${script}" paged\r\n`);
    }
    mcp.saveServer('wrapped', { type: 'stdio', command, args, env: { PID_FILE: pidFile, STAYS: '1' } });
    await mcp.listTools('wrapped');
    const pid = await pidIn(pidFile);
    expect(alive(pid)).toBe(true);
    await mcp.disconnect('wrapped');
    await until(() => !alive(pid));
    expect(alive(pid)).toBe(false);
  }, 20_000);

  it('ends when it is removed or changed while it is still starting', async () => {
    const pidFile = path.join(dir, 'mute.pid');
    local('mute', 'mute', { PID_FILE: pidFile, STAYS: '1' });
    const first = mcp.listTools('mute').then(
      () => null,
      (e: unknown) => e,
    );
    const pid = await pidIn(pidFile);
    mcp.removeServer('mute');
    // (well before the 60 seconds it gets to start)
    expect(String(await first)).toContain('while it was starting');
    await until(() => !alive(pid));
    // and one at a link that never answers, either way
    const silent = http.createServer(() => {});
    await new Promise<void>((r) => silent.listen(0, '127.0.0.1', () => r()));
    mcp.saveServer('silent', { url: `http://127.0.0.1:${(silent.address() as AddressInfo).port}/mcp` });
    const second = mcp.listTools('silent').then(
      () => null,
      (e: unknown) => e,
    );
    await mcp.disconnect('silent');
    expect(String(await second)).toContain('while it was starting');
    await closeServer(silent);
  }, 30_000);

  it('ends after the test of a server that is turned off', async () => {
    const pidFile = path.join(dir, 'off.pid');
    mcp.saveServer('off', {
      type: 'stdio',
      command: process.execPath,
      args: [script, 'paged'],
      env: { PID_FILE: pidFile },
      enabled: false,
    });
    expect((await mcp.testServer('off')).map((t) => t.name)).toEqual(['first', 'second']);
    const pid = await pidIn(pidFile);
    await until(() => !alive(pid));
    expect(alive(pid)).toBe(false);
  }, 20_000);
});

describe('starting a .cmd on Windows', () => {
  if (process.platform !== 'win32') return;
  it("starts an npm shim's script itself, and refuses what cmd.exe would run", () => {
    fs.writeFileSync(path.join(dir, 'cli.js'), '');
    const shim = path.join(dir, 'tool.cmd');
    fs.writeFileSync(shim, '@ECHO off\r\n"%_prog%"  "%dp0%\\cli.js" %*\r\n');
    const args = ['-y', 'x', 'https://x.example/mcp?core=true&all=1', 'a "b"'];
    const direct = mcp.resolveCommand(shim, args);
    expect(direct.command).toMatch(/node\.exe$/i);
    expect(direct.args).toEqual([path.join(dir, 'cli.js'), ...args]);
    // the npx that comes with Node
    fs.writeFileSync(shim, 'SET "NPX_CLI_JS=%~dp0\\cli.js"\r\n"%NODE_EXE%" "%NPX_CLI_JS%" %*\r\n');
    expect(mcp.resolveCommand(shim, ['&']).args).toEqual([path.join(dir, 'cli.js'), '&']);
    // node with options of its own isn't only its script; and any other .cmd goes through cmd.exe
    for (const text of ['"%_prog%" --import tsx "%dp0%\\cli.js" %*\r\n', '@echo off\r\necho %*\r\n']) {
      fs.writeFileSync(shim, text);
      expect(mcp.resolveCommand(shim, ['-y', 'a & b']).args).toEqual(['/c', shim, '-y', 'a & b']);
      for (const bad of [
        'x\u00a0&calc',
        'x\v&calc',
        'x\f|calc',
        'x\u3000>y',
        'x&calc',
        'a|b',
        '"',
        'a "b',
        '%PATH%',
        'a %PATH%',
        'a\nb',
        '>x',
      ])
        expect(() => mcp.resolveCommand(shim, [bad]), bad).toThrow(/can't be passed to one safely/);
    }
    // an agent runs without the one that can't start
    mcp.saveServer('odd', { type: 'stdio', command: shim, args: ['x&calc'] });
    expect(Object.keys(mcp.claudeMcpConfig('a1', ['odd']).mcpServers)).toEqual(['dashboard']);
  });
});

describe("an agent's tools", () => {
  it('come without those of a server that is slow, and wait for it only once', async () => {
    const was = { ...TOOL_WAIT };
    Object.assign(TOOL_WAIT, { first: 250, again: 20 });
    try {
      local('slowstart', 'slowcrash');
      local('fine', 'paged');
      await mcp.listTools('fine');
      const agent = newAgent({ name: 'Api', engine: 'eve', toolGroups: [], mcpServers: ['slowstart', 'fine'] });
      const told: string[] = [];
      const names = async () =>
        (await gatherTools(agent, (ev) => ev.kind === 'status' && told.push(ev.text))).defs.map((d) => d.function.name);
      expect(await names()).toEqual(expect.arrayContaining(['fine__first', 'fine__second']));
      expect(told.join()).toContain('slowstart unavailable');
      // (given the longer wait again, it would have said how it failed)
      TOOL_WAIT.first = 30_000;
      told.length = 0;
      await names();
      expect(told.join()).toContain('taking long');
    } finally {
      Object.assign(TOOL_WAIT, was);
    }
  });
});

describe('a server at a link that forgets or speaks the older way', () => {
  let server: http.Server;
  let base = '';
  let session = 0;
  const calls: string[] = [];
  let events: http.ServerResponse | null = null;
  const answer = (m: { id?: number; method: string; params?: { protocolVersion?: string } }) =>
    m.method === 'initialize'
      ? {
          protocolVersion: m.params?.protocolVersion,
          capabilities: { tools: {} },
          serverInfo: { name: 'fake', version: '1' },
        }
      : m.method === 'tools/list'
        ? { tools: [{ name: 'hello', inputSchema: { type: 'object' } }] }
        : { content: [{ type: 'text', text: 'hi' }] };
  beforeAll(async () => {
    server = http.createServer((req, res) => {
      let body = '';
      req.on('data', (d) => (body += d));
      req.on('end', () => {
        if (req.url === '/sse' && req.method === 'GET') {
          events = res.writeHead(200, { 'content-type': 'text/event-stream' });
          return void res.write('event: endpoint\ndata: /say\n\n');
        }
        if (req.method !== 'POST' || req.url === '/sse') return void res.writeHead(405).end();
        const m = JSON.parse(body) as Parameters<typeof answer>[0];
        const reply = JSON.stringify({ jsonrpc: '2.0', id: m.id, result: answer(m) });
        if (req.url === '/say') {
          res.writeHead(202).end();
          if (m.id !== undefined) events?.write(`event: message\ndata: ${reply}\n\n`);
          return;
        }
        if (m.method === 'initialize') session++;
        else if (req.headers['mcp-session-id'] !== `s${session}`)
          return void res.writeHead(404).end('Session not found');
        if (m.id === undefined) return void res.writeHead(202).end();
        calls.push(m.method);
        res.writeHead(200, { 'content-type': 'application/json', 'mcp-session-id': `s${session}` }).end(reply);
      });
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterAll(() => {
    server.closeAllConnections();
    return new Promise<void>((r) => server.close(() => r()));
  });

  it('is connected again when it no longer knows the session', async () => {
    mcp.saveServer('restarts', { type: 'http', url: `${base}/mcp` });
    expect((await mcp.callTool('restarts', 'hello')).text).toBe('hi');
    // (restarted: what it knew is gone)
    session = 50;
    calls.length = 0;
    expect((await mcp.callTool('restarts', 'hello')).text).toBe('hi');
    expect(calls).toEqual(['initialize', 'tools/call']);
    session = 90;
    expect((await mcp.listTools('restarts', { test: true })).map((t) => t.name)).toEqual(['hello']);
  });

  it('is handed to Claude Code as the older kind, once that is known', async () => {
    const kind = (name: string) => mcp.claudeMcpConfig('a1', [name]).mcpServers[name];
    mcp.saveServer('older', { type: 'http', url: `${base}/sse` });
    expect(kind('older')).toMatchObject({ type: 'http' });
    expect((await mcp.listTools('older')).map((t) => t.name)).toEqual(['hello']);
    expect(kind('older')).toMatchObject({ type: 'sse', url: `${base}/sse` });
    // kept when something else of it changes, not with another link
    mcp.saveServer('older', { type: 'http', url: `${base}/sse`, description: 'Old one' });
    expect(kind('older')).toMatchObject({ type: 'sse' });
    mcp.saveServer('older', { type: 'http', url: `${base}/mcp` });
    expect(kind('older')).toMatchObject({ type: 'http' });
    mcp.saveServer('said', { type: 'sse', url: `${base}/sse` });
    expect(kind('said')).toMatchObject({ type: 'sse' });
    expect(mcp.listServers().said).toMatchObject({ type: 'http', sse: true });
  });
});

describe('a server at a link', () => {
  let server: http.Server;
  let base = '';
  const seen: { method: string; path: string }[] = [];
  beforeAll(async () => {
    server = http.createServer((req, res) => {
      seen.push({ method: req.method || '', path: req.url || '' });
      req.resume();
      if (req.url?.startsWith('/locked')) res.writeHead(401, { 'content-type': 'text/plain' }).end('no key');
      else if (req.url?.startsWith('/forbidden')) res.writeHead(403, { 'content-type': 'text/plain' }).end('not yours');
      else res.writeHead(404, { 'content-type': 'text/plain' }).end('nothing here');
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterAll(() => new Promise<void>((r) => server.close(() => r())));

  it('that wants a key says so, and does not try the older way', async () => {
    seen.length = 0;
    mcp.saveServer('locked', { type: 'http', url: `${base}/locked`, headers: { Authorization: 'Bearer old' } });
    await expect(mcp.testServer('locked')).rejects.toThrow(/needs a sign-in or a key \(it answered 401 Unauthorized\)/);
    // (the older SSE way opens with a GET)
    expect(seen.filter((r) => r.method === 'GET')).toEqual([]);
    mcp.saveServer('forbidden', { type: 'http', url: `${base}/forbidden`, headers: {} });
    await expect(mcp.testServer('forbidden')).rejects.toThrow(/it answered 403 Forbidden/);
  });

  it('that answers neither way shows both errors', async () => {
    mcp.saveServer('gone', { type: 'http', url: `${base}/gone`, headers: {} });
    const err = await mcp.testServer('gone').then(
      () => null,
      (e: unknown) => e as Error,
    );
    expect(err?.message).toMatch(/Streamable HTTP: .*404/);
    expect(err?.message).toMatch(/SSE: .*404/);
  });
});
