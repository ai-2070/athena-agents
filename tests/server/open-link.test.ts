// Opening a web link in the default browser (server/files.ts openLink): the desktop app's page asks, because its
// window doesn't open links itself. Only in the desktop app, and only http and https. Nothing is really opened here.
import { afterEach, describe, expect, it, vi } from 'vitest';

const opened = vi.hoisted(() => [] as string[]);
vi.mock('../../server/util.ts', async (orig) => ({
  ...(await orig<typeof import('../../server/util.ts')>()),
  openWithShell: (target: string) => void opened.push(target),
}));
import { openLink } from '../../server/files.ts';

afterEach(() => {
  delete process.env.DASH_DESKTOP;
  opened.length = 0;
});

describe('opening a web link in the browser', () => {
  it('opens http and https links, in the desktop app', () => {
    process.env.DASH_DESKTOP = '1';
    openLink('https://github.com/ai-2070/athena-agents');
    openLink('http://127.0.0.1:4800/api/file?path=a%20b');
    expect(opened).toEqual(['https://github.com/ai-2070/athena-agents', 'http://127.0.0.1:4800/api/file?path=a%20b']);
  });

  it('refuses anything else: a file, a script, another scheme, not a link', () => {
    process.env.DASH_DESKTOP = '1';
    for (const bad of ['file:///etc/passwd', 'javascript:alert(1)', 'mailto:a@b.c', '/Applications/X.app', 'x', ''])
      expect(() => openLink(bad)).toThrow('Only web links (http or https) open from here.');
    expect(() => openLink('https://a.test/\nopen -a Terminal')).toThrow(/Only web links/);
    expect(() => openLink('https://a.test/ x')).toThrow(/Only web links/);
    expect(opened).toEqual([]);
  });

  it('is only for the desktop app: a browser opens its own links', () => {
    expect(() => openLink('https://github.com')).toThrow('Links open from here only in the desktop app.');
    expect(opened).toEqual([]);
  });
});
