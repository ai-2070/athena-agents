// ffprobe's way to the web (a proxy that refuses the dashboard), and the files a local playlist names.
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AddressInfo } from 'node:net';
import { checkListed, withCheckedWeb } from '../../server/mediaprobe.ts';
import { PORT, setPort } from '../../server/util.ts';
import { closeServer } from './wait.ts';

const portOf = (s: http.Server | net.Server) => (s.address() as AddressInfo).port;

describe('withCheckedWeb()', () => {
  let site: http.Server;
  let dashboard: http.Server;
  let hits = 0;
  const was = PORT;
  beforeAll(async () => {
    site = http.createServer((req, res) => res.end(`${req.url} ${req.headers.range ?? ''} ${req.headers.connection}`));
    dashboard = http.createServer((_, res) => (hits++, res.end('secret')));
    for (const s of [site, dashboard]) await new Promise<void>((r) => s.listen(0, '127.0.0.1', () => r()));
    setPort(portOf(dashboard));
  });
  afterAll(async () => {
    setPort(was);
    await closeServer(site);
    await closeServer(dashboard);
  });
  // what a program sends its proxy, and all it gets back
  const through = (env: Record<string, string | undefined>, ...sends: string[]) =>
    new Promise<string>((resolve, reject) => {
      let text = '';
      const s = net.connect(Number(new URL(env.http_proxy!).port), '127.0.0.1', () => s.write(sends.shift()!));
      s.on('data', (d: Buffer) => {
        text += d;
        const next = sends.shift();
        if (next) s.write(next);
      });
      s.on('error', reject);
      s.on('close', () => resolve(text));
    });

  it('passes requests on, and refuses the dashboard under any of its names', async () => {
    await withCheckedWeb(async (env) => {
      const at = `127.0.0.1:${portOf(site)}`;
      const ok = await through(env, `GET http://${at}/a?b=1 HTTP/1.1\r\nHost: ${at}\r\nRange: bytes=5-\r\n\r\n`);
      expect(ok).toMatch(/^HTTP\/1\.1 200/);
      expect(ok).toContain('/a?b=1 bytes=5- close');
      // (a tunnel, as https links use)
      const tunnel = await through(
        env,
        `CONNECT ${at} HTTP/1.1\r\n\r\n`,
        `GET /t HTTP/1.1\r\nHost: x\r\nConnection: close\r\n\r\n`,
      );
      expect(tunnel).toMatch(/^HTTP\/1\.1 200 Connection established\r\n\r\nHTTP\/1\.1 200/);
      for (const host of ['127.0.0.1', 'localhost', '127.1', '[::1]', '0.0.0.0', '2130706433']) {
        const name = `${host}:${PORT}`;
        expect(await through(env, `GET http://${name}/api/x HTTP/1.1\r\n\r\n`), host).toMatch(/^HTTP\/1\.1 403/);
        expect(await through(env, `CONNECT ${name} HTTP/1.1\r\n\r\n`), host).toMatch(/^HTTP\/1\.1 403/);
      }
      expect(await through(env, 'GET file:///etc/passwd HTTP/1.1\r\n\r\n')).toMatch(/^HTTP\/1\.1 403/);
      // one connection is for one request: a second one never goes along with the first
      const both = `GET http://${at}/1 HTTP/1.1\r\n\r\nGET http://127.0.0.1:${PORT}/2 HTTP/1.1\r\n\r\n`;
      expect(await through(env, both)).not.toContain('secret');
    });
    expect(hits).toBe(0);
  });

  it('goes on through your own proxy, and not to the dashboard', async () => {
    const asked: string[] = [];
    const yours = net.createServer((s) => {
      s.on('error', () => {});
      s.once('data', (d: Buffer) => {
        asked.push(String(d));
        s.end('HTTP/1.1 200 OK\r\nContent-Length: 2\r\n\r\nhi');
      });
    });
    await new Promise<void>((r) => yours.listen(0, '127.0.0.1', () => r()));
    const names = ['http_proxy', 'no_proxy'] as const;
    const before = names.map((n) => process.env[n]);
    process.env.http_proxy = `http://me:p%40ss@127.0.0.1:${portOf(yours)}`;
    process.env.no_proxy = '';
    try {
      await withCheckedWeb(async (env) => {
        const r = await through(env, 'GET http://media.example/a HTTP/1.1\r\nHost: media.example\r\n\r\n');
        expect(r).toContain('hi');
        expect(asked[0]).toMatch(/^GET http:\/\/media\.example\/a HTTP\/1\.1/);
        expect(asked[0]).toContain(`Proxy-Authorization: Basic ${Buffer.from('me:p@ss').toString('base64')}`);
        await through(env, 'CONNECT media.example:443 HTTP/1.1\r\n\r\n');
        expect(asked[1]).toMatch(/^CONNECT media\.example:443 HTTP\/1\.1/);
        expect(await through(env, `GET http://localhost:${PORT}/ HTTP/1.1\r\n\r\n`)).toMatch(/^HTTP\/1\.1 403/);
        expect(asked).toHaveLength(2);
      });
    } finally {
      names.forEach((n, i) => (before[i] === undefined ? delete process.env[n] : (process.env[n] = before[i])));
      await new Promise<void>((r) => yours.close(() => r()));
    }
  });
});

describe('checkListed()', () => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'lists-'));
  const own = path.join(base, 'own');
  fs.mkdirSync(own);
  afterAll(() => fs.rmSync(base, { recursive: true, force: true }));
  const put = (name: string, data: string | Buffer) => {
    fs.writeFileSync(path.join(own, name), data);
    return path.join(own, name);
  };
  const allowed = (f: string) => !path.relative(own, f).startsWith('..') && !path.isAbsolute(path.relative(own, f));
  const check = (name: string) => () => checkListed(path.join(own, name), allowed);

  it('lets media, text and playlists of files in the folders through', () => {
    put('a.ts', Buffer.from([0x47, 0, 1, 2]));
    put('words.srt', '1\n00:00:01,000 --> 00:00:02,000\n../../hello\n');
    put(
      'ok.m3u8',
      '#EXTM3U\n#EXT-X-KEY:METHOD=AES-128,URI="key.bin"\n#EXTINF:1,\na.ts\n#EXTINF:1,\nhttps://x.example/b.ts\n',
    );
    put('master.m3u8', '#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=1\nok.m3u8\nmaster.m3u8\n');
    for (const name of ['a.ts', 'words.srt', 'ok.m3u8', 'master.m3u8']) expect(check(name), name).not.toThrow();
  });

  it('refuses one that names a file outside, also through another list, and lists it can’t read', () => {
    put('up.m3u8', '#EXTM3U\n#EXTINF:1,\n../secret.ts\n');
    put('key.m3u8', '#EXTM3U\n#EXT-X-MAP:URI="../secret.mp4"\n#EXTINF:1,\na.ts\n');
    put('full.m3u8', `#EXTM3U\r#EXTINF:1,\r${path.join(base, 'secret.ts')}\r`);
    put('nested.m3u8', '#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=1\nup.m3u8\n');
    for (const name of ['up.m3u8', 'key.m3u8', 'full.m3u8', 'nested.m3u8'])
      expect(check(name), name).toThrow(/outside the folders/);
    put('odd.m3u8', '#EXTM3U\n#EXTINF:1,\nsubfile,,start,0,end,9,,:../secret.ts\n');
    put('crypt.m3u8', '#EXTM3U\n#EXTINF:1,\ncrypto+file:../secret.ts\n');
    for (const name of ['odd.m3u8', 'crypt.m3u8']) expect(check(name), name).toThrow(/can't be checked/);
    put('all.txt', "ffconcat version 1.0\nfile '../secret.ts'\n");
    put('dash.mpd', '<?xml version="1.0"?>\n<MPD><BaseURL>../</BaseURL></MPD>');
    for (const name of ['all.txt', 'dash.mpd']) expect(check(name), name).toThrow(/a list of other files/);
    put('run.avs', 'Version()');
    expect(check('run.avs')).toThrow(/runs code/);
  });
});
