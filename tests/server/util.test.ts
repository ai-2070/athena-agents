import { spawn } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs';
import http from 'node:http';
import type net from 'node:net';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  dataPath,
  DATA,
  UnreadableFile,
  parseFrontmatter,
  readJSON,
  readJSONStrict,
  renderTemplate,
  run,
  slugify,
  streamFile,
  truncate,
  uid,
  unreadableFiles,
  writeJSON,
  TREE_KILL,
  killTreeOf,
} from '../../server/util.ts';
import { until } from './wait.ts';

describe('util', () => {
  it('uses the throwaway data folder from DASH_DATA', () => {
    expect(DATA).toBe(path.resolve(process.env.DASH_DATA!));
    expect(dataPath('a', 'b.json')).toBe(path.join(DATA, 'a', 'b.json'));
  });

  it('slugify makes safe ids', () => {
    expect(slugify('Hello World!')).toBe('hello-world');
    expect(slugify('  Ünïcode — Test  ')).toMatch(/^[a-z0-9-]+$/);
    // never an empty id
    expect(slugify('')).toBe('item');
    // a name with no a-z or 0-9 gets one of its own, the same each time
    expect(slugify('翻訳')).toMatch(/^item-[0-9a-f]{8}$/);
    expect(slugify(' 翻訳 ')).toBe(slugify('翻訳'));
    expect(slugify('要約')).not.toBe(slugify('翻訳'));
  });

  it('uid is unique and keeps its prefix', () => {
    const a = uid('r');
    const b = uid('r');
    expect(a).not.toBe(b);
    expect(a.startsWith('r')).toBe(true);
  });

  it('writeJSON / readJSON round-trip, with a fallback for missing or broken files', () => {
    const file = dataPath('t', 'x.json');
    writeJSON(file, { n: 1, list: ['a'] });
    expect(readJSON<{ n: number; list: string[] }>(file, null)).toEqual({ n: 1, list: ['a'] });
    expect(readJSON(dataPath('t', 'missing.json'), { fallback: true })).toEqual({ fallback: true });
    fs.writeFileSync(dataPath('t', 'broken.json'), '{ not json');
    expect(readJSON(dataPath('t', 'broken.json'), null)).toBeNull();
    fs.rmSync(dataPath('t', 'broken.json'));
  });

  it('reads JSON saved with a mark at its start (BOM), and a blank file as none', () => {
    const file = dataPath('t', 'bom.json');
    fs.writeFileSync(file, '\uFEFF{"n": 2}');
    expect(readJSON(file, null)).toEqual({ n: 2 });
    writeJSON(file, { n: 3 });
    expect(readJSON(file, null)).toEqual({ n: 3 });
    // (what a power cut can leave: nothing in it to lose)
    fs.writeFileSync(file, '\0\0\0');
    expect(readJSONStrict(file, 'none')).toBe('none');
    writeJSON(file, { n: 4 });
    expect(readJSON(file, null)).toEqual({ n: 4 });
  });

  it('never writes over a file that is there but cannot be read, and names it', () => {
    const file = dataPath('t', 'damaged.json');
    writeJSON(file, { keys: 3 });
    fs.writeFileSync(file, '{"keys": 3,}');
    expect(() => readJSONStrict(file, {})).toThrow(/damaged\.json can't be read/);
    expect(() => writeJSON(file, { ...readJSON<object>(file, {}), one: 1 })).toThrow(UnreadableFile);
    expect(() => writeJSON(file, { all: 'of it' }, { whole: true })).toThrow(file);
    expect(fs.readFileSync(file, 'utf8')).toBe('{"keys": 3,}');
    expect(unreadableFiles().map((e) => e.notice)).toEqual([expect.stringContaining(file)]);
    fs.writeFileSync(file, '{"keys": 3}');
    writeJSON(file, { ...readJSON<object>(file, {}), one: 1 });
    expect(readJSON(file, null)).toEqual({ keys: 3, one: 1 });
    expect(unreadableFiles()).toEqual([]);
  });

  it('waits for a file another program holds for a moment; held longer, what was made without it is not saved', () => {
    const file = dataPath('t', 'held.json');
    writeJSON(file, { a: 1 });
    const real = fs.readFileSync;
    let held = 2;
    const spy = vi.spyOn(fs, 'readFileSync').mockImplementation(((p: fs.PathOrFileDescriptor, o?: never) => {
      if (p === file && held-- > 0) throw Object.assign(new Error('EBUSY'), { code: 'EBUSY' });
      return real(p, o);
    }) as typeof fs.readFileSync);
    try {
      expect(readJSON(file, null)).toEqual({ a: 1 });
      held = 6;
      const now = readJSON<object>(file, {});
      expect(now).toEqual({});
      // (it reads again by now)
      expect(() => writeJSON(file, { ...now, b: 2 })).toThrow(UnreadableFile);
      writeJSON(file, { ...readJSON<object>(file, {}), b: 2 });
    } finally {
      spy.mockRestore();
    }
    expect(readJSON(file, null)).toEqual({ a: 1, b: 2 });
  });

  it('keeps a damaged record of its own work beside the new one, and replaces a damaged cache', () => {
    const file = dataPath('t', 'journal.json');
    fs.writeFileSync(file, '{"runs": [');
    writeJSON(file, { runs: [] }, { damaged: 'aside' });
    expect(readJSON(file, null)).toEqual({ runs: [] });
    const aside = fs.readdirSync(dataPath('t')).filter((n) => n.startsWith('journal.json.damaged-'));
    expect(aside.map((n) => fs.readFileSync(dataPath('t', n), 'utf8'))).toEqual(['{"runs": [']);
    fs.writeFileSync(file, 'x');
    writeJSON(file, [1], { damaged: 'replace' });
    expect(readJSON(file, null)).toEqual([1]);
  });

  it('closes a file whose download is dropped, and sends one whole otherwise', async () => {
    const file = dataPath('t', 'video.bin');
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, Buffer.alloc(8 * 1024 * 1024, 1));
    const opened = vi.spyOn(fs, 'createReadStream');
    const server = http.createServer((req, res) => streamFile(res, req.url === '/gone' ? `${file}.gone` : file));
    await new Promise<void>((done) => void server.listen(0, '127.0.0.1', () => done()));
    const url = `http://127.0.0.1:${(server.address() as net.AddressInfo).port}`;
    try {
      await new Promise<void>((done) => {
        const req = http.get(url, (res) => {
          res.once('data', () => req.destroy());
          res.once('close', () => done());
          res.on('error', () => {});
        });
        req.on('error', () => {});
      });
      await until(() => opened.mock.results[0].value.closed === true);
      expect((await (await fetch(url)).arrayBuffer()).byteLength).toBe(8 * 1024 * 1024);
      await expect(fetch(`${url}/gone`).then((r) => r.text())).rejects.toThrow();
    } finally {
      opened.mockRestore();
      server.closeAllConnections();
      server.close();
    }
  });

  it('renderTemplate fills {{placeholders}}', () => {
    expect(renderTemplate('Hi {{name}}, {{missing}}!', { name: 'Ada' })).toContain('Hi Ada');
  });

  it('truncate keeps short text and shortens long text', () => {
    expect(truncate('short', 100)).toBe('short');
    const long = truncate('x'.repeat(500), 100);
    expect(long.length).toBeLessThan(200);
  });

  it('parseFrontmatter splits meta and body', () => {
    const r = parseFrontmatter('---\nname: Writer\ndescription: writes\n---\nBody text');
    expect(r.meta.name).toBe('Writer');
    expect(r.meta.description).toBe('writes');
    expect(r.body.trim()).toBe('Body text');
    // (a mark at the start, as some editors on Windows save, and values that go on over indented lines)
    const long = parseFrontmatter(
      '\uFEFF---\nname: Writer\ndescription: writes long\n  texts well\nnote: "one:\n  two"\nlist: |\n  a\n  b\n---\nBody',
    );
    expect(long).toEqual({
      meta: { name: 'Writer', description: 'writes long texts well', note: 'one: two', list: 'a\nb' },
      body: 'Body',
    });
    expect(parseFrontmatter('no frontmatter').body).toBe('no frontmatter');
  });
});

// Stop and the time limit end what a command started too, not only the shell (Windows: taskkill /t does).
describe.skipIf(process.platform === 'win32')('run() stopping a command', () => {
  const gone = (pid: number) => {
    try {
      process.kill(pid, 0);
      return false;
    } catch {
      return true;
    }
  };

  it('ends what it started when the time is up, and does not wait on it', async () => {
    const started = Date.now();
    const r = await run('sh', ['-c', 'sleep 30 & echo $!; wait'], { timeout: 500 });
    expect(Date.now() - started).toBeLessThan(10_000);
    expect(r.stderr).toContain('timed out');
    const pid = Number(r.stdout.trim());
    expect(pid).toBeGreaterThan(0);
    for (const end = Date.now() + 5000; !gone(pid) && Date.now() < end;) await new Promise((r) => setTimeout(r, 50));
    expect(gone(pid)).toBe(true);
  });

  it('ends what it started when stopped', async () => {
    const stop = new AbortController();
    const pending = run('sh', ['-c', 'sleep 30 & echo $!; wait'], { timeout: 60_000, signal: stop.signal });
    await new Promise((r) => setTimeout(r, 300));
    stop.abort();
    const r = await pending;
    expect(r.stderr).toContain('[stopped]');
    const pid = Number(r.stdout.trim());
    for (const end = Date.now() + 5000; !gone(pid) && Date.now() < end;) await new Promise((r) => setTimeout(r, 50));
    expect(gone(pid)).toBe(true);
  });
});

describe('ending a process and what it started (Windows)', () => {
  const was = { ...TREE_KILL };
  const start = async () => {
    const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' });
    await once(child, 'spawn');
    return { child, pid: child.pid!, closed: once(child, 'exit') };
  };
  afterEach(() => void Object.assign(TREE_KILL, was));

  it('tries again when Windows refuses for a moment', async () => {
    const { child, pid, closed } = await start();
    let tries = 0;
    TREE_KILL.waits = [1, 1, 1];
    TREE_KILL.run = async () => (++tries < 3 ? 1 : (child.kill('SIGKILL'), 0));
    await killTreeOf(pid);
    await closed;
    expect(tries).toBe(3);
  });

  it('ends at least the process itself when it keeps refusing', async () => {
    const { pid, closed } = await start();
    let tries = 0;
    TREE_KILL.waits = [1, 1];
    TREE_KILL.run = async () => (tries++, 1);
    await killTreeOf(pid);
    await closed;
    expect(tries).toBe(3);
  });

  it('leaves a process alone once the one it was asked about has ended', async () => {
    const { child, pid, closed } = await start();
    let asked = false;
    TREE_KILL.waits = [1];
    TREE_KILL.run = async () => ((asked = true), 1);
    await killTreeOf(pid, () => asked);
    expect(child.exitCode).toBeNull();
    expect(() => process.kill(pid, 0)).not.toThrow();
    child.kill('SIGKILL');
    await closed;
  });
});

describe('run() with a lot of output', () => {
  it('keeps the start and the real end, saying how much was left out', async () => {
    const r = await run(process.execPath, ['-e', "process.stdout.write('start' + 'x'.repeat(5000) + 'the real end')"], {
      maxBytes: 200,
    });
    expect(r.stdout.startsWith('start')).toBe(true);
    expect(r.stdout.endsWith('the real end')).toBe(true);
    expect(r.stdout).toMatch(/characters left out/);
    expect(r.stdout.length).toBeLessThan(300);
  });
});

describe('which()', () => {
  it.runIf(process.platform === 'win32')('finds a name that already ends in .exe, as it is', async () => {
    const { clearWhichCache, which } = await import('../../server/util.ts');
    const dir = fs.mkdtempSync(path.join(DATA, 'which-'));
    fs.writeFileSync(path.join(dir, 'tool-here.exe'), '');
    const was = process.env.PATH;
    process.env.PATH = `${dir};${was}`;
    try {
      clearWhichCache();
      expect(which('tool-here.exe')).toBe(path.join(dir, 'tool-here.exe'));
      expect(which('tool-here')).toBe(path.join(dir, 'tool-here.exe'));
    } finally {
      process.env.PATH = was;
      clearWhichCache();
    }
  });

  it('Scan again finds a program installed since it was last looked for', async () => {
    const { clearWhichCache, which } = await import('../../server/util.ts');
    const { discoverPrograms } = await import('../../server/programs.ts');
    const dir = fs.mkdtempSync(path.join(DATA, 'which-later-'));
    const name = `later-tool-${Date.now()}`;
    const file = path.join(dir, process.platform === 'win32' ? `${name}.exe` : name);
    const was = process.env.PATH;
    process.env.PATH = `${dir}${path.delimiter}${was}`;
    try {
      clearWhichCache();
      expect(which(name)).toBeNull();
      fs.writeFileSync(file, '');
      expect(which(name)).toBeNull();
      await discoverPrograms(true);
      expect(which(name)).toBe(file);
    } finally {
      process.env.PATH = was;
      clearWhichCache();
    }
  }, 60_000);
});
