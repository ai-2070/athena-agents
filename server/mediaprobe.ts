// Keeps ffprobe, which needs no approval, to what its agent may read. A web link can send it on (a redirect, a
// playlist's parts), so it goes to the web through a small proxy of ours that refuses the dashboard, whatever asks for
// it. A file can name others too (a playlist's parts): each has to be one the agent may read.
import dns from 'node:dns/promises';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { isDashboardUrl, isLocalAddress } from './agentfetch.ts';
import { PORT } from './util.ts';

// ---------- links ----------
/** The proxy you have set for programs, when this host goes through it (http_proxy and no_proxy, as ffmpeg reads them). */
function yourProxy(host: string): URL | null {
  const at = process.env.http_proxy || process.env.HTTP_PROXY || '';
  if (!/^http:\/\//i.test(at) || !URL.canParse(at)) return null;
  const direct = (process.env.no_proxy || process.env.NO_PROXY || '').split(/[\s,]+/).filter(Boolean);
  return direct.some((d) => d === '*' || host === d.replace(/^\./, '') || host.endsWith(`.${d.replace(/^\./, '')}`))
    ? null
    : new URL(at);
}

/** Connects to what a link is at; throws when that is the dashboard. The address that was checked is the one used. */
async function reach(to: URL): Promise<{ socket: net.Socket; proxy: URL | null }> {
  if (await isDashboardUrl(to)) throw new Error("Agents can't fetch the dashboard's own pages.");
  const host = to.hostname.replace(/^\[|\]$/g, '');
  const port = Number(to.port || (to.protocol === 'https:' ? 443 : 80));
  const proxy = yourProxy(host);
  if (proxy) return { socket: net.connect(Number(proxy.port || 80), proxy.hostname.replace(/^\[|\]$/g, '')), proxy };
  const found = await dns.lookup(host, { all: true, verbatim: true });
  if (port === PORT && found.some((a) => isLocalAddress(a.address))) throw new Error('That is the dashboard.');
  const address = (found.find((a) => a.family === 4) ?? found[0]!).address;
  return { socket: net.connect(port, address), proxy: null };
}

const HEAD_MAX = 64 * 1024;
/** One connection of ffprobe's: a request for an http link, or a tunnel to an https one. One request each: the next
 *  one could be for somewhere else. */
function relay(client: net.Socket): void {
  let head = Buffer.alloc(0);
  const refuse = () => client.end('HTTP/1.1 403 Forbidden\r\nContent-Length: 0\r\nConnection: close\r\n\r\n');
  const onData = (d: Buffer) => {
    head = Buffer.concat([head, d]);
    const end = head.indexOf('\r\n\r\n');
    if (end < 0) return void (head.length > HEAD_MAX && client.destroy());
    client.off('data', onData);
    client.pause();
    void forward(head.toString('latin1', 0, end), head.subarray(end + 4)).catch(refuse);
  };
  const forward = async (text: string, rest: Buffer) => {
    const [first = '', ...lines] = text.split('\r\n');
    const [method = '', target = ''] = first.split(' ');
    const tunnel = method === 'CONNECT';
    const to = new URL(tunnel ? `https://${target}` : target);
    if (!tunnel && (to.protocol !== 'http:' || !/^(GET|HEAD)$/.test(method))) return void refuse();
    const { socket, proxy } = await reach(to);
    const login = proxy?.username
      ? [
          `Proxy-Authorization: Basic ${Buffer.from(
            `${decodeURIComponent(proxy.username)}:${decodeURIComponent(proxy.password)}`,
          ).toString('base64')}`,
        ]
      : [];
    const send = (...head: string[]) => socket.write(`${head.join('\r\n')}\r\n\r\n`, 'latin1');
    socket.on('error', () => client.destroy());
    socket.on('close', () => client.end());
    client.on('close', () => socket.destroy());
    socket.once('connect', () => {
      if (tunnel) {
        if (proxy) send(`CONNECT ${target} HTTP/1.1`, `Host: ${target}`, ...login);
        else client.write('HTTP/1.1 200 Connection established\r\n\r\n');
        if (rest.length) socket.write(rest);
        client.pipe(socket);
      } else {
        const kept = lines.filter((l) => !/^(proxy-|connection:|keep-alive:)/i.test(l));
        send(
          `${method} ${proxy ? to.href : to.pathname + to.search} HTTP/1.1`,
          ...kept,
          ...(proxy ? login : []),
          'Connection: close',
        );
        client.on('data', () => client.destroy());
        client.resume();
      }
      socket.pipe(client);
    });
  };
  client.on('data', onData);
  client.on('error', () => client.destroy());
}

/** Runs something with the environment that sends its web requests through the proxy, which is there only that long. */
export async function withCheckedWeb<T>(use: (env: Record<string, string | undefined>) => Promise<T>): Promise<T> {
  const open = new Set<net.Socket>();
  const server = net.createServer((client) => {
    open.add(client);
    client.on('close', () => open.delete(client));
    relay(client);
  });
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => resolve());
  });
  // (however they were written: on Windows two spellings are one variable, and the wrong one could win)
  const env: Record<string, string | undefined> = {};
  for (const k of Object.keys(process.env)) if (/^(http|no)_proxy$/i.test(k)) env[k] = undefined;
  env.http_proxy = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  try {
    return await use(env);
  } finally {
    server.close();
    for (const s of open) s.destroy();
  }
}

// ---------- files that name others ----------
const START_BYTES = 4096;
const LIST_MAX = 5 * 1024 * 1024;
const FILES_MAX = 20_000;

/** The start of a text file up to LIST_MAX, or '' for anything else (text has no zero bytes: media soon has one). */
function listText(file: string): string {
  const fd = fs.openSync(file, 'r');
  try {
    const start = Buffer.alloc(START_BYTES);
    const some = start.subarray(0, fs.readSync(fd, start, 0, START_BYTES, 0));
    // (a list with a zero byte further on is still read as one)
    if (some.includes(0) && !/^#EXTM3U|^ffconcat/.test(some.toString('latin1'))) return '';
    const all = Buffer.alloc(Math.min(fs.fstatSync(fd).size, LIST_MAX + 1));
    return all.subarray(0, fs.readSync(fd, all, 0, all.length, 0)).toString('utf8');
  } finally {
    fs.closeSync(fd);
  }
}

/** Checks every file a local playlist names, and theirs in turn, with `allowed` (by full path). Throws on one that isn't
 *  allowed, and on the kinds of list whose files can't be told. */
export function checkListed(file: string, allowed: (full: string) => boolean): void {
  if (/\.avs$/i.test(file)) throw new Error('An AviSynth script runs code, so it can’t be looked at here.');
  const seen = new Set<string>();
  const waiting = [file];
  for (let at = waiting.pop(); at !== undefined; at = waiting.pop()) {
    if (seen.has(at)) continue;
    if (seen.size >= FILES_MAX) throw new Error(`${path.basename(file)} names too many files to check.`);
    seen.add(at);
    const text = listText(at);
    if (/^ffconcat|<MPD|<CompositionPlaylist/i.test(text))
      throw new Error(
        `${path.basename(at)} is a list of other files of a kind that can't be checked. Give one of its files.`,
      );
    if (!text.startsWith('#EXTM3U')) continue;
    if (Buffer.byteLength(text) > LIST_MAX) throw new Error(`${path.basename(at)} is too long a playlist to check.`);
    for (const line of text.split(/[\r\n\0]+/)) {
      const named = line.startsWith('#') ? [...line.matchAll(/URI="?([^",]*)/gi)].map((m) => m[1]!) : [line];
      for (const name of named.map((n) => n.trim()).filter(Boolean)) {
        // (web addresses in a local playlist aren't opened at all: see the protocols it is run with)
        if (/^(https?|data):/i.test(name)) continue;
        if (/^([a-z][a-z0-9+.-]+:|subfile,)/i.test(name))
          throw new Error(`The playlist names ${name}, which can't be checked.`);
        const full = path.resolve(path.dirname(at), name);
        // (with what looks like a query left out too)
        for (const f of new Set([full, full.replace(/[?#].*$/, '')])) {
          if (!allowed(f))
            throw new Error(`The playlist names ${name}, which is outside the folders this agent may read.`);
          if (fs.statSync(f, { throwIfNoEntry: false })?.isFile()) waiting.push(f);
        }
      }
    }
  }
}
