// Exercise only a staged runtime, a fake provider and a fake authenticated tool bridge.
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { Client } from 'eve/client';
import { Database } from 'bun:sqlite';
import type { ChildProcess } from 'node:child_process';

const root = path.resolve(import.meta.dirname, '..');
const entry = path.resolve(process.argv[2] || path.join(root, 'runtime/eve/.output/launch.mjs'));
const executable = process.argv[3] || process.execPath;
const sandboxTemplates = process.argv[4] || path.join(root, 'runtime/eve/.eve/sandbox-cache');
if (!fs.existsSync(entry)) throw new Error('Build the Eve runtime before running its smoke check.');
const temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'athena-eve-smoke-'));
fs.cpSync(sandboxTemplates, path.join(temporary, '.eve', 'sandbox-cache'), { recursive: true });
// (an empty node_modules, as in many home folders, stops Bun downloading a package the runtime can't find)
fs.mkdirSync(path.join(temporary, 'node_modules'));
const token = crypto.randomBytes(32).toString('hex');
const bridgeToken = crypto.randomBytes(32).toString('hex');
const binding = crypto.randomBytes(16).toString('hex');
const observations: { model: string; messages: unknown; tools?: { function: { name: string } }[] }[] = [];
let toolCalls = 0;
let modelHeld = false;
let output = '';
let child: ChildProcess | undefined;
let launches = 0;
const interrupt = process.argv.includes('--interrupt-after-reply');
const checkpointWindow =
  process.argv.find((value) => value.startsWith('--checkpoint-window='))?.split('=')[1] || 'commit';
assert(['commit', 'model'].includes(checkpointWindow));
const interruptModel = interrupt && checkpointWindow === 'model';
let checkpointHeld = false;
const checkpointProbe = path.join(temporary, 'checkpoint-probe.mjs');
// Hang the worker inside the SQLite transaction that saves the reply's finished step, then kill it: the store must
// roll that back, and the reply must still come once without asking the model again. Since @workflow/world-local
// 5.6.0 a step, its event and the run change commit together, so this is the one save point left.
// This preload exists only in this throwaway fixture, never in the runtime build.
if (interrupt && !interruptModel)
  fs.writeFileSync(
    checkpointProbe,
    `
import fs from 'node:fs';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const sqlite = process.versions.bun ? require('bun:sqlite').Database : require('node:sqlite').DatabaseSync;
let completed = 0;
const prepare = sqlite.prototype.prepare;
sqlite.prototype.prepare = function (sql, ...rest) {
  const statement = prepare.call(this, sql, ...rest);
  if (!String(sql).startsWith('UPDATE steps SET doc')) return statement;
  const run = statement.run;
  statement.run = function (doc, ...params) {
    let step;
    try { step = JSON.parse(doc); } catch {}
    if (step?.status === 'completed' && step.stepName?.endsWith('//turnStep') && ++completed === 2) {
      fs.writeSync(2, 'ATHENA_CHECKPOINT_HELD\\n');
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0);
    }
    return run.call(this, doc, ...params);
  };
  return statement;
};
`,
  );

const fixture = http.createServer(async (req, res) => {
  try {
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(Buffer.from(chunk));
    const body: unknown = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    assert(body && typeof body === 'object');
    if (req.url === '/v1/chat/completions') {
      assert.equal(req.headers.authorization, 'Bearer fixture-provider-key');
      assert('model' in body && 'messages' in body);
      const request = body as (typeof observations)[number];
      observations.push(request);
      const seenToolResult = JSON.stringify(request.messages).includes('ATHENA_TOOL_RESULT');
      const tool = request.tools?.find((item) => item.function.name.includes('probe'));
      assert(tool, 'Only the allowed Athena tool should be offered.');
      assert.equal(request.tools?.length, 1, 'Eve default tools must be disabled.');
      const delta = seenToolResult
        ? { content: 'ATHENA_EVE_REPLY' }
        : {
            tool_calls: [
              {
                index: 0,
                id: 'probe-call',
                type: 'function',
                function: { name: tool.function.name, arguments: '{"value":"proof"}' },
              },
            ],
          };
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      res.write(
        `data: ${JSON.stringify({ id: 'fixture', object: 'chat.completion.chunk', model: request.model, choices: [{ index: 0, delta, finish_reason: null }] })}\n\n`,
      );
      if (interruptModel && observations.length === 2) {
        modelHeld = true;
        return;
      }
      res.end(
        `data: ${JSON.stringify({ id: 'fixture', object: 'chat.completion.chunk', model: request.model, choices: [{ index: 0, delta: {}, finish_reason: seenToolResult ? 'stop' : 'tool_calls' }], usage: { prompt_tokens: 100, completion_tokens: 10, total_tokens: 110 } })}\n\ndata: [DONE]\n\n`,
      );
      return;
    }
    assert.equal(req.headers.authorization, `Bearer ${bridgeToken}`);
    assert('binding' in body && body.binding === binding);
    res.setHeader('content-type', 'application/json');
    if (req.url === '/configuration') {
      res.end(
        JSON.stringify({
          runId: 'smoke-run',
          provider: 'custom',
          model: 'athena-proof',
          baseUrl: `${fixtureUrl}/v1`,
          apiKey: 'fixture-provider-key',
          instructions: 'ATHENA_DYNAMIC_INSTRUCTIONS',
          contextWindow: 64000,
          effort: '',
          cacheKey: 'smoke-binding',
          maxModelSteps: 16,
          costLimitUsd: 2,
          costBaseline: 0,
          tools: [
            {
              name: 'probe',
              description: 'Read the proof value.',
              inputSchema: {
                type: 'object',
                properties: { value: { type: 'string' } },
                required: ['value'],
                additionalProperties: false,
              },
            },
          ],
        }),
      );
    } else if (req.url === '/policy') {
      res.end(JSON.stringify({ status: 'approved' }));
    } else {
      assert.equal(req.url, '/tool');
      assert('input' in body);
      assert(
        body.input &&
          typeof body.input === 'object' &&
          'sessionId' in body.input &&
          typeof body.input.sessionId === 'string',
      );
      assert('callId' in body.input && typeof body.input.callId === 'string');
      assert('name' in body.input && body.input.name === 'probe');
      assert('args' in body.input);
      assert.deepEqual(body.input.args, { value: 'proof' });
      toolCalls++;
      res.end(JSON.stringify({ text: 'ATHENA_TOOL_RESULT' }));
    }
  } catch (error) {
    res.writeHead(500);
    res.end(error instanceof Error ? error.message : String(error));
  }
});
fixture.listen(0, '127.0.0.1');
await once(fixture, 'listening');
const fixtureAddress = fixture.address();
assert(fixtureAddress && typeof fixtureAddress !== 'string');
const fixtureUrl = `http://127.0.0.1:${fixtureAddress.port}`;
const listener = net.createServer();
listener.listen(0, '127.0.0.1');
await once(listener, 'listening');
const runtimeAddress = listener.address();
assert(runtimeAddress && typeof runtimeAddress !== 'string');
const runtimePort = runtimeAddress.port;
await new Promise<void>((resolve) => listener.close(() => resolve()));
const runtimeUrl = `http://127.0.0.1:${runtimePort}`;

async function stop() {
  if (!child || child.exitCode !== null) return;
  const stopped = once(child, 'exit');
  // (a worker held inside a transaction can't run its SIGTERM handler: kill it outright, like a crash)
  child.kill(checkpointHeld ? 'SIGKILL' : 'SIGTERM');
  await stopped;
}

async function start() {
  launches++;
  child = spawn(
    executable,
    [
      ...(interrupt && !interruptModel && launches === 1
        ? [path.basename(executable).startsWith('node') ? '--import' : '--preload', checkpointProbe]
        : []),
      entry,
    ],
    {
      cwd: temporary,
      windowsHide: true,
      env: {
        ...process.env,
        NODE_ENV: 'production',
        HOST: '127.0.0.1',
        NITRO_HOST: '127.0.0.1',
        PORT: String(runtimePort),
        NITRO_PORT: String(runtimePort),
        HOME: temporary,
        USERPROFILE: temporary,
        DASH_DATA: temporary,
        WORKFLOW_LOCAL_DATA_DIR: path.join(temporary, 'workflow'),
        WORKFLOW_LOCAL_BASE_URL: runtimeUrl,
        WORKFLOW_INLINE_OWNERSHIP: '0',
        ATHENA_EVE_TOKEN: token,
        ATHENA_EVE_BRIDGE_TOKEN: bridgeToken,
        ATHENA_EVE_BRIDGE_URL: fixtureUrl,
      },
      // launch.mjs exits when stdin closes, as it does under the dashboard.
      stdio: ['pipe', 'pipe', 'pipe'],
    },
  );
  child.stdout?.on('data', (data: Buffer) => {
    output += data.toString();
  });
  child.stderr?.on('data', (data: Buffer) => {
    output += data.toString();
    if (data.toString().includes('ATHENA_CHECKPOINT_HELD')) checkpointHeld = true;
  });
  let spawnError: Error | undefined;
  child.on('error', (error) => {
    spawnError = error;
  });
  const deadline = Date.now() + 30000;
  while (Date.now() < deadline) {
    if (spawnError) throw spawnError;
    if (child.exitCode !== null) throw new Error(`Eve exited: ${output}`);
    try {
      if ((await fetch(`${runtimeUrl}/eve/v1/health`, { signal: AbortSignal.timeout(1000) })).ok) return;
    } catch {
      /* wait for the private server */
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(`Eve did not start: ${output}`);
}

try {
  const started = performance.now();
  await start();
  console.log(`eve smoke: private runtime ready in ${Math.round(performance.now() - started)} ms`);
  const refused = await fetch(`${runtimeUrl}/eve/v1/session`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ message: 'unauthorized' }),
  });
  assert.equal(refused.status, 401);
  assert.equal(observations.length, 0);
  const client = new Client({ baseUrl: runtimeUrl, auth: { bearer: token }, headers: { 'x-athena-binding': binding } });
  const { session, delivery } = await client.sessions.create({ message: 'Use the proof tool.' });
  if (interrupt) {
    // (the reply is delivered only once its step is saved, so both windows kill the worker before it arrives)
    const deadline = Date.now() + 10000;
    const held = () => (interruptModel ? modelHeld : checkpointHeld);
    while (!held() && Date.now() < deadline) await new Promise((resolve) => setTimeout(resolve, 10));
    assert(
      held(),
      interruptModel
        ? 'The fake provider must hold an unfinished model call.'
        : 'The fault probe must hold the reply checkpoint before killing the process.',
    );
    await stop();
    await start();
    console.log('eve smoke: active work resumes after restart without a new input');
  }
  const result = await delivery.result({ signal: AbortSignal.timeout(30000) });
  assert.equal(result.status, 'completed', JSON.stringify(result));
  assert.equal(result.reply, 'ATHENA_EVE_REPLY');
  assert.equal(toolCalls, 1);
  assert(JSON.stringify(observations[0]?.messages).includes('ATHENA_DYNAMIC_INSTRUCTIONS'));
  console.log('eve smoke: authentication, dynamic model/instructions and gated bridge round trip ok');
  const saved = session.state;
  // Test an idle restart here, once the turn's steps are saved; a crash while saving is the commit window.
  const checkpointDeadline = Date.now() + 5000;
  for (; !interrupt;) {
    // (the store keeps everything in one SQLite file since @workflow/world-local 5.6.0)
    const store = path.join(temporary, '.eve', '.workflow-data', 'world.db');
    let running = false;
    if (fs.existsSync(store)) {
      const db = new Database(store, { readonly: true });
      try {
        const rows = db.query<{ doc: string }, []>('select doc from steps').all();
        running = rows.some((row) => {
          const step: unknown = JSON.parse(row.doc);
          return typeof step === 'object' && step !== null && 'status' in step && step.status === 'running';
        });
      } finally {
        db.close();
      }
    }
    if (!running) break;
    assert(Date.now() < checkpointDeadline, 'The first turn must finish checkpointing.');
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  if (!interrupt) {
    await stop();
    await start();
  }
  console.log('eve smoke: runtime restarted, sending follow-up');
  const attached = client.sessions.attach(saved.sessionId, { streamIndex: saved.streamIndex });
  const response = await attached.send('Continue after restart.');
  const resumed = await response.result({ signal: AbortSignal.timeout(45000) });
  assert.equal(resumed.status, 'completed', JSON.stringify(resumed));
  assert.equal(resumed.reply, 'ATHENA_EVE_REPLY');
  assert.equal(toolCalls, 1);
  assert.equal(observations.length, interruptModel ? 4 : 3, 'Only the unfinished model call may run again.');
  console.log('eve smoke: saved session survives runtime restart');
  const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+j2ioAAAAASUVORK5CYII=';
  const media = await attached.send([
    { type: 'text', text: 'Inspect the attached image and document.' },
    { type: 'file', data: `data:image/png;base64,${png}`, mediaType: 'image/png', filename: 'proof.png' },
    {
      type: 'file',
      data: `data:application/pdf;base64,${Buffer.from('%PDF-1.4\n1 0 obj<</Type/Catalog>>endobj\n%%EOF').toString('base64')}`,
      mediaType: 'application/pdf',
      filename: 'proof.pdf',
    },
  ]);
  const mediaResult = await media.result({ signal: AbortSignal.timeout(30000) });
  assert.equal(mediaResult.status, 'completed', JSON.stringify(mediaResult));
  const modelInput = JSON.stringify(observations.at(-1)?.messages);
  assert(modelInput.includes(png), 'The image bytes must reach the model.');
  assert(modelInput.includes('application/pdf'), 'The document must reach the model.');
  assert(fs.existsSync(path.join(temporary, '.eve', '.workflow-data', 'world.db')));
  console.log('eve smoke: image and PDF input without Docker, private writable workflow storage ok');
} catch (error) {
  console.error(`eve smoke: observed ${observations.length} model calls and ${toolCalls} tool calls`);
  console.error(output.slice(-8000));
  throw error;
} finally {
  await stop();
  fixture.closeAllConnections();
  await new Promise<void>((resolve) => fixture.close(() => resolve()));
  // Only the absolute directory returned by mkdtemp is removed.
  assert(temporary.startsWith(path.join(os.tmpdir(), 'athena-eve-smoke-')));
  fs.rmSync(temporary, { recursive: true, force: true });
}
