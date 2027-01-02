// Starting the dashboard again while it is up: the second copy shows the first one and ends, before it touches the
// work the first has going. One that crashed leaves nothing behind that stops the next start.
import { spawn } from 'node:child_process';
import type { ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { removeFolder } from '../../scripts/remove-folder.ts';
import { claimDataFolder } from '../../server/instance.ts';
import { ownershipPort } from '../../server/ownershipport.ts';
import { dataPath, IS_WIN, realTarget } from '../../server/util.ts';

const folder = (name: string) => {
  const dir = dataPath('claims', name);
  fs.mkdirSync(dir, { recursive: true });
  return dir;
};
const held = async (port: number, dir: string, waitMs = 0) => {
  const claim = await claimDataFolder(port, { folder: dir, waitMs });
  if (claim.taken) throw new Error('it was taken');
  return claim;
};

describe('the lock of a data folder', () => {
  it('is for one dashboard, which says where it is, and is free again once that one ends', async () => {
    const dir = folder('one');
    const first = await held(4801, dir);
    expect(await claimDataFolder(4802, { folder: dir })).toEqual({ taken: true, port: 4801 });
    // (another folder's is its own)
    await (await held(4803, folder('two'))).release();
    await first.release();
    await (await held(4802, dir)).release();
  });

  it('waits for one that is stopping', async () => {
    const dir = folder('stopping');
    const first = await held(4801, dir);
    first.stopping();
    // (not for ever)
    expect(await claimDataFolder(4802, { folder: dir, waitMs: 0 })).toEqual({ taken: true, port: 4801 });
    const next = held(4802, dir, 30_000);
    await first.release();
    await (await next).release();
  });

  it('never keeps the dashboard from starting because another program has that port', async () => {
    const dir = folder('foreign');
    const real = realTarget(dir)!;
    const other = net.createServer((s) => void s.on('error', () => {}).end('SSH-2.0-something'));
    other.listen({ host: '127.0.0.1', port: ownershipPort(`dashboard:${IS_WIN ? real.toLowerCase() : real}`) });
    await once(other, 'listening');
    try {
      expect((await claimDataFolder(4801, { folder: dir })).taken).toBe(false);
    } finally {
      other.close();
    }
  });
});

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'dash-second-'));
const running = new Set<ChildProcess>();
afterAll(async () => {
  for (const c of running) c.kill('SIGKILL');
  await removeFolder(tmp);
});

const freePort = async (): Promise<number> => {
  const s = net.createServer().listen(0, '127.0.0.1');
  await once(s, 'listening');
  const { port } = s.address() as net.AddressInfo;
  await new Promise((done) => s.close(done));
  return port;
};
/** A server on a data folder of its own in the throwaway folder: what it prints, and its exit code once it ends. */
function start(data: string, port: number) {
  const home = path.join(tmp, `home-${data}`);
  fs.mkdirSync(home, { recursive: true });
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => k.toUpperCase() !== 'PATH'));
  const child = spawn(process.execPath, ['server/index.ts', '--port', String(port), '--no-open'], {
    cwd: path.resolve(import.meta.dirname, '..', '..'),
    // (no engine's program is found: none is asked anything)
    env: {
      ...env,
      PATH: path.dirname(process.execPath),
      DASH_DATA: path.join(tmp, data),
      HOME: home,
      USERPROFILE: home,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  running.add(child);
  let text = '';
  for (const out of [child.stdout, child.stderr]) out.on('data', (d: Buffer) => (text += String(d)));
  const ended = once(child, 'exit').then(([code]) => {
    running.delete(child);
    return code as number | null;
  });
  const up = async () => {
    while (!text.includes(`is running at http://localhost:${port}`)) {
      if (child.exitCode !== null) throw new Error(`it ended (${child.exitCode}):\n${text}`);
      await new Promise((r) => setTimeout(r, 50));
    }
  };
  return { child, ended, up, text: () => text };
}

describe('the server', () => {
  it('leaves the work of the one that is up alone, on its port or another', async () => {
    const port = await freePort();
    const first = start('data', port);
    // a request from before it is ready waits for its answer
    let early: Response | null = null;
    while (!early && first.child.exitCode === null)
      early = await fetch(`http://127.0.0.1:${port}/api/projects`).catch(() => null);
    expect(early?.status).toBe(200);
    await first.up();

    const run = path.join(tmp, 'data', 'projects', 'default', 'runs', 'r1.json');
    fs.mkdirSync(path.dirname(run), { recursive: true });
    fs.writeFileSync(run, JSON.stringify({ id: 'r1', status: 'running', steps: [{ status: 'running' }] }));
    const upload = path.join(tmp, 'data', 'tmp', 'received', 'x.part');
    fs.mkdirSync(path.dirname(upload), { recursive: true });
    fs.writeFileSync(upload, 'half');
    const untouched = () => {
      expect(JSON.parse(fs.readFileSync(run, 'utf8')).status).toBe('running');
      expect(fs.existsSync(upload)).toBe(true);
    };

    const same = start('data', port);
    expect(await same.ended).toBe(0);
    expect(same.text()).toContain(`already running at http://localhost:${port}`);
    untouched();
    const elsewhere = start('data', await freePort());
    expect(await elsewhere.ended).toBe(0);
    expect(elsewhere.text()).toContain(`already running at http://localhost:${port}`);
    untouched();
    // another data folder is another dashboard, unless the port is taken
    const clash = start('data-2', port);
    expect(await clash.ended).toBe(0);
    expect(clash.text()).toContain('already running');
    const own = start('data-2', await freePort());
    await own.up();
    own.child.kill('SIGKILL');
    await own.ended;

    // a crash: nothing is left that stops the next start, which picks up what was cut off
    first.child.kill('SIGKILL');
    await first.ended;
    const again = start('data', port);
    await again.up();
    expect(JSON.parse(fs.readFileSync(run, 'utf8')).status).toBe('stopped');
    again.child.kill('SIGKILL');
    await again.ended;
  }, 120_000);
});
