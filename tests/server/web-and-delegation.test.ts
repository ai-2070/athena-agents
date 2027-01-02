// fetch_url reads pages as Markdown in parts (downloaded once), and await_agent waits for several helpers at once.
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { callTool } from '../../server/tools.ts';
import { forgetPages, pageTextOf } from '../../server/webread.ts';
import { htmlToMarkdown } from '../../server/htmlmarkdown.ts';
import { awaitHandoffs } from '../../server/handoffs.ts';
import { saveHandoff } from '../../server/execution.ts';
import { activeProject } from '../../server/store.ts';

let server: http.Server;
let hits = 0;
// what /changing answers next
let changing = { status: 200, text: '' };
const base = () => `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
const reader = { id: 'reader', name: 'Reader', toolGroups: ['browser'] };

beforeAll(async () => {
  server = http.createServer((req, res) => {
    hits++;
    if (req.url === '/long')
      return void res.writeHead(200, { 'content-type': 'text/plain' }).end(`${'x'.repeat(30_000)}THE-END`);
    if (req.url === '/changing')
      return void res.writeHead(changing.status, { 'content-type': 'text/plain' }).end(changing.text);
    if (req.url === '/pic')
      return void res.writeHead(200, { 'content-type': 'image/png' }).end(Buffer.from([0x89, 0x50]));
    res
      .writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
      .end(
        '<html><head><title>Hi &amp; bye</title><script>evil()</script></head><body><nav>Menu</nav><h1>Big</h1><p>See <a href="/docs">the docs</a>.</p><pre>  keep   spacing</pre><footer>Legal</footer></body></html>',
      );
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
});
afterAll(() => new Promise<void>((r) => server.close(() => r())));

describe('htmlToMarkdown', () => {
  it('keeps headings, links and code, and leaves out scripts, menus and footers', () => {
    const md = htmlToMarkdown(
      '<title>T</title><nav>Menu</nav><h2>Part</h2><ul><li>one</li><li>two</li></ul><p>A <a href="/x">link</a> &amp; <code>code</code>&#33;</p><pre>a\n  b</pre><script>x()</script><footer>F</footer>',
      'https://example.com/page',
    );
    expect(md).toContain('Title: T');
    expect(md).toContain('## Part');
    expect(md).toContain('- one\n- two');
    expect(md).toContain('A [link](https://example.com/x) & `code`!');
    expect(md).toContain('```\na\n  b\n```');
    expect(md).not.toMatch(/Menu|x\(\)|\bF\b/);
  });

  it('keeps what is written with < and > in code, links and headings', () => {
    const md = htmlToMarkdown(
      '<h2>The &lt;dialog&gt; element</h2><p>Use <code>&lt;div&gt;</code> or <code>Array&lt;string&gt;</code>: see <a href="/d">&lt;details&gt; here</a>, when 1 < 2 and 3 > 2. &amp;lt; stays.</p>',
      'https://example.com/',
    );
    expect(md).toBe(
      '## The <dialog> element\n\nUse `<div>` or `Array<string>`: see [<details> here](https://example.com/d), when 1 < 2 and 3 > 2. &lt; stays.',
    );
  });

  it('reads a page that is all in one form, and links however they are quoted', () => {
    expect(
      htmlToMarkdown(
        `<body><form id="aspnetForm"><p>The <a href="/it's">first</a>, <a href=/b class=x>second</a> and <a data-href="/no" name="c">third</a>.</p><select><option>No</option></select></form></body>`,
        'https://example.com/',
      ),
    ).toBe("The [first](https://example.com/it's), [second](https://example.com/b) and third.");
  });

  it('reads any 5 MB of broken page in a few seconds', () => {
    const size = 5 * 1024 * 1024;
    const pieces = [
      '<',
      '<!--',
      '<form ',
      '<a href="x">',
      '<title',
      '<h1>',
      '</nav ',
      '<svg><a href=x><code>',
      '<p>a</p>',
    ];
    const pages = [
      ...pieces.map((p) => p.repeat(Math.ceil(size / p.length))),
      `<pre>${' '.repeat(size)}x</pre>`,
      `<a href${' '.repeat(size)}>x</a>`,
    ];
    // (each took minutes to hours when the time grew with the square of the length)
    for (const page of pages) {
      const from = performance.now();
      htmlToMarkdown(page);
      expect(performance.now() - from).toBeLessThan(15_000);
    }
  }, 180_000);
});

describe('the encoding of a page', () => {
  const bytes = (...n: number[]) => new Uint8Array(n);
  const ascii = (s: string, ...rest: number[]) => new Uint8Array([...Buffer.from(s, 'latin1'), ...rest]);
  it('is what the site, or the page itself, says', () => {
    expect(pageTextOf(bytes(0x93, 0xfa, 0x96, 0x7b), 'text/html; charset=Shift_JIS')).toBe('日本');
    expect(pageTextOf(ascii('<meta charset="windows-1251">', 0xcf, 0xf0), 'text/html')).toMatch(/Пр$/);
    expect(
      pageTextOf(
        ascii('<meta http-equiv="Content-Type" content="text/html; charset=euc-kr">', 0xc7, 0xd1),
        'text/html',
      ),
    ).toMatch(/한$/);
    expect(pageTextOf(ascii('<?xml version="1.0" encoding="ISO-8859-1"?>', 0xe9), 'application/rss+xml')).toMatch(/é$/);
    expect(pageTextOf(bytes(0xff, 0xfe, 0x41, 0x00), 'text/plain')).toBe('A');
  });
  it('is UTF-8 when nothing says, or Western European when it isn’t', () => {
    const utf8 = new Uint8Array(Buffer.from('é日'));
    expect(pageTextOf(utf8, 'text/html')).toBe('é日');
    expect(pageTextOf(utf8, 'text/html; charset=made-up')).toBe('é日');
    expect(pageTextOf(bytes(0x63, 0x61, 0x66, 0xe9), 'text/html')).toBe('café');
    // (cut in the middle of a letter: still UTF-8)
    expect(pageTextOf(utf8.subarray(0, 4), 'text/html', true)).toBe('é');
  });
});

describe('fetch_url', () => {
  it('reads a page again from its start, and never answers with an old error', async () => {
    const read = async (args: object = {}) =>
      (await callTool(reader, 'fetch_url', { url: `${base()}/changing`, ...args })).text;
    changing = { status: 503, text: 'Busy' };
    expect(await read()).toContain('HTTP 503');
    changing = { status: 200, text: `one${'x'.repeat(30_000)}end-one` };
    expect(await read()).toMatch(/^HTTP 200 .*\n\none/);
    changing = { status: 200, text: `two${'x'.repeat(30_000)}end-two` };
    // (the next part is of the page as it was when its first part was read)
    expect(await read({ offset: 20_000 })).toContain('end-one');
    expect(await read()).toMatch(/\n\ntwo/);
    expect(await read({ offset: 20_000 })).toContain('end-two');
  });

  it('returns a page as Markdown', async () => {
    const r = (await callTool(reader, 'fetch_url', { url: `${base()}/` })).text;
    expect(r).toMatch(/^HTTP 200 /);
    expect(r).toContain('Title: Hi & bye');
    expect(r).toContain('# Big');
    expect(r).toContain(`[the docs](${base()}/docs)`);
    expect(r).not.toContain('evil');
  });

  it('reads a long page in parts, downloading it once', async () => {
    forgetPages();
    hits = 0;
    const first = (await callTool(reader, 'fetch_url', { url: `${base()}/long` })).text;
    expect(first).toMatch(/Continue with offset 20000\./);
    expect(first).not.toContain('THE-END');
    const next = (await callTool(reader, 'fetch_url', { url: `${base()}/long`, offset: 20000 })).text;
    expect(next).toContain('THE-END');
    expect(hits).toBe(1);
  });

  it('caps a part, and says when a link is not text', async () => {
    const r = (await callTool(reader, 'fetch_url', { url: `${base()}/long`, max_chars: 10_000_000 })).text;
    expect(r).toContain('THE-END');
    expect((await callTool(reader, 'fetch_url', { url: `${base()}/pic` })).text).toMatch(/image\/png file, not text/);
  });
});

describe('await_agent with several handles', () => {
  const handoff = (id: string, done: boolean) =>
    saveHandoff({
      id,
      from: 'boss',
      projectId: activeProject().id,
      to: 'helper',
      toName: `Helper ${id}`,
      chatId: `c-${id}`,
      runId: `r-${id}`,
      task: 'work',
      startedAt: Date.now() - 1000,
      ...(done ? { answer: `answer ${id}`, endedAt: Date.now() } : {}),
    });

  it('returns as soon as one is done, and says which are still working', async () => {
    handoff('h-done', true);
    handoff('h-busy', false);
    const r = await awaitHandoffs(['h-done', 'h-busy'], 'boss', { waitS: 30 });
    expect(r.text).toContain('[h-done] Helper h-done says:\nanswer h-done');
    expect(r.text).toContain('[h-busy] Helper h-busy is still working');
    expect(r.text).toContain('call await_agent again with handles ["h-busy"]');
  });

  it('with all, waits for every one (here: until the wait runs out)', async () => {
    const started = Date.now();
    const r = await awaitHandoffs(['h-done', 'h-busy'], 'boss', { all: true, waitS: 1 });
    expect(Date.now() - started).toBeGreaterThanOrEqual(900);
    expect(r.text).toContain('Still working');
  });

  it("refuses a handle that isn't there or belongs to someone else", async () => {
    expect((await awaitHandoffs(['h-done', 'nope'], 'boss')).text).toMatch(/No handoff with handle nope/);
    expect((await awaitHandoffs(['h-done', 'h-busy'], 'someone-else')).text).toMatch(/belongs to another agent/);
  });
});
