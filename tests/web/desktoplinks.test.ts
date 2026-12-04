// The desktop app: web links that leave the page (new tab, another site, window.open) go to the default browser
// through the server; links the page handles itself, and everything in a browser, are left alone.
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { state } from '../../web/core.ts';
import { followDesktopLinks, outsideUrl } from '../../web/desktoplinks.ts';
import type { AppState } from '../../shared/types.ts';

const opened: string[] = [];
// (the test page's own address, as the app's would be its server's)
const here = window.location.href;
// (its own window.open: happy-dom's link default calls window.open, which a browser's doesn't)
const win = { document, location: window.location, open: () => null } as unknown as Window;
beforeAll(() => {
  window.open = () => null;
  followDesktopLinks(win, (url) => opened.push(url));
});
afterEach(() => {
  opened.length = 0;
  state.data = null;
  document.body.innerHTML = '';
});
const desktop = (on: boolean) => (state.data = { desktop: on } as AppState);
const link = (href: string, attrs: Record<string, string> = {}) => {
  const a = document.createElement('a');
  a.href = href;
  for (const [k, v] of Object.entries(attrs)) a.setAttribute(k, v);
  a.append(document.createElement('span'));
  document.body.append(a);
  return a;
};
const click = (el: Element, init: MouseEventInit = {}, type = 'click') => {
  const e = new MouseEvent(type, { bubbles: true, cancelable: true, button: 0, ...init });
  el.dispatchEvent(e);
  return e.defaultPrevented;
};

describe('which links leave the page', () => {
  it('a web link in a new tab, or to another site; not one in this tab here, nor mailto', () => {
    expect(outsideUrl('https://github.com/x', false, here)).toBe('https://github.com/x');
    expect(outsideUrl('/api/file?path=a', true, here)).toBe(new URL('/api/file?path=a', here).href);
    expect(outsideUrl('#/agents', false, here)).toBeNull();
    expect(outsideUrl('mailto:a@b.c', true, here)).toBeNull();
    expect(outsideUrl('', true, here)).toBeNull();
  });
});

describe('in the desktop app', () => {
  it('sends a link that opens a new tab to the default browser, also clicked on what is inside it', () => {
    desktop(true);
    const a = link('https://github.com/ai-2070/athena-agents', { target: '_blank' });
    expect(click(a.firstElementChild!)).toBe(true);
    expect(opened).toEqual(['https://github.com/ai-2070/athena-agents']);
  });

  it('and a middle click, and window.open', () => {
    desktop(true);
    click(link('https://github.com/a'), { button: 1 }, 'auxclick');
    expect(win.open('https://github.com/b', '_blank', 'noopener')).toBeNull();
    expect(opened).toEqual(['https://github.com/a', 'https://github.com/b']);
  });

  it("leaves the page's own links alone: in-page ones, downloads, and ones a handler took", () => {
    desktop(true);
    expect(click(link('#/agents'))).toBe(false);
    expect(click(link('https://github.com/x', { target: '_blank', download: '' }))).toBe(false);
    const handled = link('https://github.com/y', { target: '_blank' });
    handled.addEventListener('click', (e) => e.preventDefault());
    click(handled);
    expect(opened).toEqual([]);
  });
});

it('does nothing in a browser', () => {
  desktop(false);
  expect(click(link('https://github.com/x', { target: '_blank' }))).toBe(false);
  expect(opened).toEqual([]);
});
