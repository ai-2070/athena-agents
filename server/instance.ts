// One dashboard at a time per data folder. A second one would take the first one's runs for work a crash cut off, and
// both would write the same files. Who has the folder listens on a loopback port worked out from it (ownershipport.ts)
// and says so to whoever asks: the kernel lets go of the port when that process ends, so a crash leaves no lock behind.
import { createHash } from 'node:crypto';
import net from 'node:net';
import { ownershipPort } from './ownershipport.ts';
import { DATA, IS_WIN, realTarget } from './util.ts';

interface Holder {
  app: 'athena-agents';
  /** a fingerprint of its data folder: two folders can land on one port */
  folder: string;
  /** where its page is */
  port: number;
  /** it is on its way out (a restart needn't give up) */
  stopping: boolean;
}

export type Claim =
  { taken: false; stopping: () => void; release: () => Promise<void> } | { taken: true; port: number };

const ANSWER_MS = 2000;
/** How long a dashboard that is stopping gets to end: its agents are stopped first. */
const STOPPING_MS = 20_000;

/** What listens on the lock port says, or null when it isn't a dashboard. */
function ask(lock: number): Promise<Holder | null> {
  return new Promise((resolve) => {
    let text = '';
    const socket = net.connect({ host: '127.0.0.1', port: lock });
    const done = () => {
      clearTimeout(timer);
      socket.destroy();
      let holder: Partial<Holder> | null = null;
      try {
        holder = JSON.parse(text) as Partial<Holder> | null;
      } catch {
        /* not one of ours */
      }
      const ours =
        holder?.app === 'athena-agents' && typeof holder.folder === 'string' && Number.isInteger(holder.port);
      resolve(ours ? (holder as Holder) : null);
    };
    const timer = setTimeout(done, ANSWER_MS);
    socket.setEncoding('utf8');
    socket.on('data', (d: string) => {
      text += d;
      // (something else may talk without end)
      if (text.length > 2000) done();
    });
    socket.on('error', done);
    socket.on('close', done);
  });
}

/** Takes the data folder for the dashboard on `port`, or says where the one that has it is. Waits for one that is
 *  stopping. When an unrelated program has the lock port the dashboard starts without the lock (and says so), rather
 *  than not at all. */
export async function claimDataFolder(
  port: number,
  { folder = DATA, waitMs = STOPPING_MS }: { folder?: string; waitMs?: number } = {},
): Promise<Claim> {
  const real = realTarget(folder) || folder;
  const key = `dashboard:${IS_WIN ? real.toLowerCase() : real}`;
  const lock = ownershipPort(key);
  const me: Holder = {
    app: 'athena-agents',
    folder: createHash('sha256').update(key).digest('hex'),
    port,
    stopping: false,
  };
  const until = Date.now() + waitMs;
  for (;;) {
    const server = net.createServer((socket) => {
      socket.on('error', () => {});
      socket.end(JSON.stringify(me));
    });
    const mine = await new Promise<boolean>((resolve) => {
      server.once('error', () => resolve(false));
      server.listen({ host: '127.0.0.1', port: lock, exclusive: true }, () => resolve(true));
    });
    if (mine) {
      server.on('error', () => {});
      server.unref();
      return {
        taken: false,
        stopping: () => void (me.stopping = true),
        release: () => new Promise((resolve) => void server.close(() => resolve())),
      };
    }
    const holder = await ask(lock);
    if (holder?.folder === me.folder && (!holder.stopping || Date.now() > until))
      return { taken: true, port: holder.port };
    if (!holder || holder.folder !== me.folder) {
      // (it may have ended between the two: then the port is free now)
      if (Date.now() < until && !holder && (await ended(lock))) continue;
      console.log(`  (Port ${lock}, which shows that a data folder is in use, is taken by another program.)`);
      return { taken: false, stopping: () => {}, release: () => Promise.resolve() };
    }
    await new Promise((r) => setTimeout(r, 250));
  }
}

/** Nothing listens there any more. */
function ended(lock: number): Promise<boolean> {
  return new Promise((resolve) => {
    const server = net.createServer();
    server.once('error', () => resolve(false));
    server.listen({ host: '127.0.0.1', port: lock, exclusive: true }, () => server.close(() => resolve(true)));
  });
}
