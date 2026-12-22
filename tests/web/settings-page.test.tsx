// The Settings page (React shell on Base UI) and ViewHost, which runs the plain-DOM tabs inside it.
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { state } from '../../web/core.ts';
import { DEFAULT_LOOK } from '../../web/look.ts';
import * as settings from '../../web/views/setup.tsx';
import { searchSettings } from '../../web/views/setup.tsx';
import { ViewHost, mountReact } from '../../web/ui/react.tsx';
import type { PlainView } from '../../web/ui/react.tsx';
import type { AppState, ServerEvent } from '../../shared/types.ts';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const settle = () => act(() => new Promise((r) => setTimeout(r, 30)));
let el: HTMLElement;

beforeEach(() => {
  document.body.innerHTML = '<div id="modal-root"></div><div id="toasts"></div><section id="view"></section>';
  el = document.getElementById('view')!;
  state.data = { settings: { look: {} } } as unknown as AppState;
  vi.stubGlobal('fetch', async () => new Response('{}'));
});
afterEach(async () => {
  act(() => settings.unmount());
  // (a change not saved yet is saved now, while fetch is still the fake one)
  await settle();
  vi.unstubAllGlobals();
});

describe('searchSettings()', () => {
  it('finds by label, the text on the page and extra words, best match first', () => {
    expect(searchSettings('accent')[0].label).toBe('Accent colour');
    expect(searchSettings('zoom').map((h) => h.label)).toEqual(['UI scale']);
    expect(searchSettings('codex')[0].label).toBe('OpenAI Codex');
    expect(searchSettings('telegram')[0]).toMatchObject({
      tab: 'gateways',
      label: 'Telegram, Slack and Discord chat gateways',
    });
    expect(searchSettings('botfather')[0].tab).toBe('gateways');
    expect(searchSettings('nothing like this')).toEqual([]);
    expect(searchSettings('   ')).toEqual([]);
  });
});

describe('the Settings page', () => {
  const open = async (hash: string) => {
    location.hash = hash;
    await act(async () => settings.render(el));
    await settle();
  };

  it('opens the tab a link names, with labelled tabs', async () => {
    await open('#/settings?tab=look');
    const on = el.querySelector('[role="tab"].on')!;
    expect(on.textContent).toBe('Appearance');
    expect(el.querySelector('[role="tablist"]')!.getAttribute('aria-label')).toBe('Settings');
    expect(el.textContent).toContain('Accent colour');
  });

  it('fades the side of the tab row that has more tabs', async () => {
    await open('#/settings?tab=look');
    const list = el.querySelector<HTMLElement>('[role="tablist"][aria-label="Settings"]')!;
    Object.defineProperty(list, 'clientWidth', { configurable: true, value: 300 });
    Object.defineProperty(list, 'scrollWidth', { configurable: true, value: 800 });
    const scrollTo = (x: number) => {
      list.scrollLeft = x;
      list.dispatchEvent(new Event('scroll'));
      return [list.style.getPropertyValue('--fade-start'), list.style.getPropertyValue('--fade-end')];
    };
    expect(scrollTo(0)).toEqual(['0px', '2.5rem']);
    expect(scrollTo(200)).toEqual(['2.5rem', '2.5rem']);
    expect(scrollTo(500)).toEqual(['2.5rem', '0px']);
  });

  it('has a Gateways tab that its link opens', async () => {
    vi.stubGlobal('fetch', async (url: string) => new Response(JSON.stringify(url === '/api/gateways' ? [] : {})));
    await open('#/settings?tab=gateways');
    const tabs = [...el.querySelectorAll('[role="tablist"][aria-label="Settings"] [role="tab"]')].map(
      (t) => t.textContent,
    );
    expect(tabs).toContain('Gateways');
    expect(el.querySelector('[role="tab"].on')!.textContent).toBe('Gateways');
    expect(el.textContent).toContain('No gateways yet');
  });

  it('search lists matching settings and jumps to the one picked', async () => {
    await open('#/settings?tab=look');
    const input = el.querySelector<HTMLInputElement>('input[aria-label="Search settings"]')!;
    await act(async () => {
      input.focus();
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, 'accent');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await settle();
    const hits = [...document.querySelectorAll<HTMLElement>('.settings-search-hit')];
    expect(hits.map((h) => h.textContent!.trim())).toEqual(['Accent colourAppearance']);
    expect(input.getAttribute('role')).toBe('combobox');
    await act(async () => hits[0].click());
    await settle();
    expect(el.querySelector('.flash-find')).not.toBeNull();
  });

  it('a hit in another part of the open tab switches to that part', async () => {
    state.data = { settings: { look: {} }, outboxPending: 0, accounts: { x: [], reddit: [] } } as unknown as AppState;
    const replies: Record<string, unknown> = {
      '/api/outbox': [],
      '/api/accounts': { x: [], reddit: [], xAppConfigured: false, redditAppConfigured: false },
      '/api/settings': {
        settings: { x: {}, reddit: {}, telegram: { chatId: '' } },
        secrets: {
          xClientSecret: { set: false },
          redditClientSecret: { set: false },
          telegramBotToken: { set: false },
          discordWebhook: { set: false },
        },
      },
    };
    vi.stubGlobal('fetch', async (url: string) => new Response(JSON.stringify(replies[url] ?? {})));
    await open('#/settings?tab=connections&sub=accounts');
    const sub = () => [...el.querySelectorAll('[role="tab"].on')].map((t) => t.textContent);
    expect(sub()).toContain('Accounts');
    const input = el.querySelector<HTMLInputElement>('input[aria-label="Search settings"]')!;
    await act(async () => {
      input.focus();
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, 'outbox');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await settle();
    const hit = [...document.querySelectorAll<HTMLElement>('.settings-search-hit')].find((h) =>
      h.textContent!.includes('Outbox (posts waiting for you)'),
    )!;
    await act(async () => hit.click());
    await settle();
    expect(sub().some((t) => t?.startsWith('Outbox'))).toBe(true);
    expect(location.hash).toContain('sub=outbox');
  });
});

describe('ViewHost', () => {
  it('draws a plain-DOM page and unmounts it when React moves on', async () => {
    const seen: string[] = [];
    const view: PlainView = {
      render: (box) => void ((box.textContent = 'plain page'), seen.push('render')),
      unmount: () => void seen.push('unmount'),
      onEvent: (ev: ServerEvent) => void seen.push(ev.type),
    };
    const host = document.createElement('div');
    document.body.append(host);
    let page!: { unmount: () => void };
    await act(async () => void (page = mountReact(host, <ViewHost view={view} />)));
    expect(host.textContent).toBe('plain page');
    await act(async () => page.unmount());
    expect(host.textContent).toBe('');
    // (tests run React's development build, which mounts twice on purpose: each render has its unmount)
    expect(seen.filter((s) => s === 'render').length).toBe(seen.filter((s) => s === 'unmount').length);
    expect(seen.at(-1)).toBe('unmount');
  });

  it('shows the error when the page fails to draw', async () => {
    const host = document.createElement('div');
    let page!: { unmount: () => void };
    await act(
      async () =>
        void (page = mountReact(
          host,
          <ViewHost view={{ render: async () => Promise.reject(new Error('no data')) }} />,
        )),
    );
    await settle();
    expect(host.textContent).toBe('Something went wrong: no data');
    await act(async () => page.unmount());
  });
});

describe('the Appearance tab', () => {
  it('picks an accent from labelled radios, applies it at once and saves it a moment later', async () => {
    const puts: unknown[] = [];
    vi.stubGlobal('fetch', async (_url: string, init: RequestInit = {}) => {
      if (init.method === 'PUT') puts.push(JSON.parse(String(init.body)));
      return new Response('{}');
    });
    location.hash = '#/settings?tab=look';
    await act(async () => settings.render(el));
    await settle();
    const group = el.querySelector('[role="radiogroup"][aria-labelledby="look-accent"]')!;
    expect(group.getAttribute('aria-labelledby')).toBe('look-accent');
    const radios = [...group.querySelectorAll<HTMLButtonElement>('[role="radio"]')];
    expect(radios.length).toBeGreaterThan(3);
    const swatch = radios.find((r) => r.textContent === 'Terracotta')!;
    await act(async () => swatch.click());
    expect(swatch.getAttribute('aria-checked')).toBe('true');
    expect(swatch.classList.contains('on')).toBe(true);
    expect(puts).toEqual([]);
    await act(() => new Promise((r) => setTimeout(r, 400)));
    expect(puts).toEqual([{ look: { ...DEFAULT_LOOK, accent: 'terracotta' } }]);
  });

  it('a change made just before leaving the tab is still saved', async () => {
    const puts: unknown[] = [];
    vi.stubGlobal('fetch', async (_url: string, init: RequestInit = {}) => {
      if (init.method === 'PUT') puts.push(JSON.parse(String(init.body)));
      return new Response('{}');
    });
    location.hash = '#/settings?tab=look';
    await act(async () => settings.render(el));
    await settle();
    const swatch = [...el.querySelectorAll<HTMLButtonElement>('[role="radio"]')].find(
      (r) => r.textContent === 'Terracotta',
    )!;
    await act(async () => swatch.click());
    // (off to another page at once, before the save was due)
    act(() => settings.unmount());
    await settle();
    expect(puts).toEqual([{ look: { ...DEFAULT_LOOK, accent: 'terracotta' } }]);
    await act(() => new Promise((r) => setTimeout(r, 400)));
    expect(puts).toHaveLength(1);
  });

  it('the Station look switches to the voxel world, and only then offers its quality', async () => {
    const puts: unknown[] = [];
    vi.stubGlobal('fetch', async (_url: string, init: RequestInit = {}) => {
      if (init.method === 'PUT') puts.push(JSON.parse(String(init.body)));
      return new Response('{}');
    });
    location.hash = '#/settings?tab=look';
    await act(async () => settings.render(el));
    await settle();
    const button = (text: string) =>
      [...el.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent === text);
    expect(button('High')).toBeUndefined();
    await act(async () => button('Voxel world')!.click());
    await act(async () => button('High')!.click());
    await act(() => new Promise((r) => setTimeout(r, 400)));
    expect(puts).toEqual([{ look: { ...DEFAULT_LOOK, stationLook: 'world', worldQuality: 'high' } }]);
  });

  it('has a UI scale slider screen readers read as a percentage, and preset sizes', async () => {
    location.hash = '#/settings?tab=look';
    await act(async () => settings.render(el));
    await settle();
    const slider = el.querySelector<HTMLInputElement>('input[type="range"][aria-label="UI scale"]')!;
    expect(slider.getAttribute('aria-valuetext')).toBe('100%');
    const big = [...el.querySelectorAll<HTMLButtonElement>('.look-presets button')].find(
      (b) => b.textContent === '125%',
    )!;
    await act(async () => big.click());
    expect(big.getAttribute('aria-pressed')).toBe('true');
    expect(el.querySelector('.look-pct')!.textContent).toBe('125%');
  });
});
