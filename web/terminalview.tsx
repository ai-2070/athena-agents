// A live terminal drawn with xterm, talking to the server over a WebSocket (/ws/term): the Terminals page and the
// Overview's panes show the same thing.
import { useEffect, useRef } from 'react';
import { Terminal } from '@xterm/xterm';
import type { ITheme } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import { WebglAddon } from '@xterm/addon-webgl';
import { openSocket } from './client/connection.ts';
import { isDark, onThemeChange, themeColor } from './theme.ts';

// xterm paints on a canvas and can't use var(): the page's colors come from theme.ts, the 16 ANSI colors are
// picked here for each side. Light is what the temple was painted with (Egyptian blue, cinnabar, malachite, ochre),
// dark what a potter had on black gloss (clay, gilt, olive). Every one reads on its background: 4.5:1 or better.
const ANSI_LIGHT = {
  black: '#2b3947',
  red: '#b3261e',
  green: '#1d6f42',
  yellow: '#855800',
  blue: '#1f5fae',
  magenta: '#8a2f7f',
  cyan: '#0a6c7c',
  white: '#4e5c69',
  brightBlack: '#637180',
  brightRed: '#cf3a2a',
  brightGreen: '#3b7d1f',
  brightYellow: '#996200',
  brightBlue: '#2f70cc',
  brightMagenta: '#a8479c',
  brightCyan: '#007c93',
  brightWhite: '#5a6876',
};
const ANSI_DARK = {
  black: '#807767',
  red: '#f0705a',
  green: '#8fbf6a',
  yellow: '#e0b04f',
  blue: '#7fa8e6',
  magenta: '#cf94c8',
  cyan: '#79c0c4',
  white: '#cfc8b9',
  brightBlack: '#958d7d',
  brightRed: '#ff937c',
  brightGreen: '#b0d98a',
  brightYellow: '#f3cf7e',
  brightBlue: '#a5c4f5',
  brightMagenta: '#e8b4e0',
  brightCyan: '#a3dbdc',
  brightWhite: '#f3eee4',
};

/** #rrggbb as #rrggbbaa (a hex colour that isn't six digits is kept as it is). */
const withAlpha = (hex: string, alpha: number): string =>
  /^#[0-9a-f]{6}$/i.test(hex)
    ? `${hex}${Math.round(alpha * 255)
        .toString(16)
        .padStart(2, '0')}`
    : hex;

/** The terminal's colors for the page as it is now: the page's own background and ink, the picked accent for
 *  the cursor and the selection. */
export function terminalTheme(dark: boolean = isDark()): ITheme {
  const accent = themeColor('accent', dark ? '#7cbad5' : '#18688e');
  const background = themeColor('bg', dark ? '#0e0f11' : '#ffffff');
  return {
    ...(dark ? ANSI_DARK : ANSI_LIGHT),
    background,
    foreground: themeColor('ink', dark ? '#eceef1' : '#1a1a1f'),
    cursor: accent,
    cursorAccent: background,
    selectionBackground: withAlpha(accent, dark ? 0.35 : 0.22),
  };
}

/** One live terminal: xterm in the page, its keystrokes to the server and its output back. */
export function XTerm({
  id,
  className = 'flex-1 min-h-0 px-6 py-4 max-md:px-3 bg-bg',
}: {
  id: string;
  className?: string;
}) {
  const host = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = host.current!;
    // where the keys went when it opened: it takes them on its first connection only if they still go there (or
    // nowhere), never on a reconnect, so it doesn't take what is being typed in another box on the page
    const before = document.activeElement;
    const mayFocus = () => {
      const now = document.activeElement;
      return !now || now === document.body || now === before || el.contains(now);
    };
    // the host's padding is painted in the terminal's own background, so it doesn't show as a frame around it
    const paint = (theme: ITheme) => {
      term.options.theme = theme;
      el.style.backgroundColor = theme.background || '';
    };
    const term = new Terminal({
      // (the page's mono font first, then what each system has: Menlo on a Mac, Consolas on Windows)
      fontFamily: "'JetBrains Mono', ui-monospace, Menlo, Consolas, monospace",
      fontSize: 13,
      cursorBlink: true,
      allowProposedApi: true,
      scrollback: 10000,
      theme: terminalTheme(),
    });
    const fit = new FitAddon();
    term.loadAddon(fit);
    term.open(el);
    el.style.backgroundColor = term.options.theme?.background || '';
    // Drawn with WebGL: block and box characters (Claude Code's mascot, TUI frames) are drawn exactly, with no
    // gaps between rows as the font's own glyphs leave. Without WebGL, or when it is lost, xterm draws as before.
    let webgl: WebglAddon | null = null;
    try {
      webgl = new WebglAddon();
      webgl.onContextLoss(() => {
        webgl?.dispose();
        webgl = null;
      });
      term.loadAddon(webgl);
    } catch {
      webgl = null;
    }
    // The connection to the terminal comes back by itself when it drops (a server restart, a sleep, falling behind):
    // the server sends what is on screen again, so the view starts over from that.
    let ws: WebSocket;
    let closed = false;
    let retry: ReturnType<typeof setTimeout> | undefined;
    let tries = 0;
    const sendSize = () => {
      try {
        fit.fit();
      } catch {
        return;
      }
      if (ws.readyState === 1) ws.send(JSON.stringify({ type: 'resize', cols: term.cols, rows: term.rows }));
    };
    const connect = (again: boolean) => {
      ws = openSocket('/ws/term', { id });
      let fresh = again;
      ws.onopen = () => {
        tries = 0;
        sendSize();
        if (!again && mayFocus()) term.focus();
      };
      ws.onmessage = (m: MessageEvent<string | ArrayBuffer>) => {
        if (fresh) {
          fresh = false;
          term.reset();
        }
        term.write(typeof m.data === 'string' ? m.data : new Uint8Array(m.data));
      };
      ws.onclose = (e) => {
        if (closed) return;
        if (e.code === 4004) return void term.write('\r\n\x1b[90m[this terminal is gone]\x1b[0m\r\n');
        if (!tries) term.write('\r\n\x1b[90m[connection lost: reconnecting…]\x1b[0m\r\n');
        retry = setTimeout(() => connect(true), Math.min(5000, 500 * 2 ** tries++));
      };
    };
    connect(false);
    const input = term.onData((d) => ws.readyState === 1 && ws.send(JSON.stringify({ type: 'input', data: d })));
    const ro = new ResizeObserver(() => sendSize());
    ro.observe(el);
    // the page went light or dark: the terminal follows, text already on screen included
    // (again a frame later: the accent's own two tones may switch after this does)
    let again = 0;
    const offTheme = onThemeChange((dark) => {
      paint(terminalTheme(dark));
      cancelAnimationFrame(again);
      again = requestAnimationFrame(() => paint(terminalTheme()));
    });
    return () => {
      offTheme();
      cancelAnimationFrame(again);
      ro.disconnect();
      input.dispose();
      closed = true;
      clearTimeout(retry);
      ws.close();
      term.dispose();
    };
  }, [id]);
  return <div className={`${className} [&_.xterm]:h-full`} ref={host} />;
}
