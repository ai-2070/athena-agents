// The page's Tailwind stylesheet builds, class names in web/ are written so Tailwind can see them, and the
// fonts come with the page.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { buildCss, CSS_ENTRY, incrementalCss } from '../../scripts/build-css.ts';
import { buildFonts, FONTS } from '../../scripts/build-fonts.ts';
import { CHAT_FONTS } from '../../shared/look.ts';

const WEB = path.resolve(import.meta.dirname, '../../web');
const sources = (dir: string): string[] =>
  fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) return sources(p);
    return /\.tsx?$/.test(e.name) ? [p] : [];
  });

describe('the stylesheet', () => {
  it('builds with the theme, the shared pieces and the utilities the page uses', async () => {
    const css = await buildCss({ minify: false });
    // tokens look.ts swaps at runtime
    expect(css).toContain('--color-accent:');
    expect(css).toContain('--color-on-accent:');
    // the raised token the control components lift with, a shared piece, Markdown defaults, a utility found in web/
    expect(css).toContain('--shadow-raised:');
    expect(css).toMatch(/\.st-menu\s*\{/);
    expect(css).toContain(':where(.md)');
    expect(css).toMatch(/\.text-dim\s*\{/);
    // the hidden class beats display utilities
    expect(css).toMatch(/\.hidden\s*\{[^}]*display:\s*none\s*!important/);
    // Safari before 17.5 (the macOS 13 desktop app) has no light-dark(): it's written out for it,
    // and the two tones follow the colour scheme the page is in
    expect(css).not.toContain('light-dark(');
    expect(css).toMatch(/:root\[data-theme="dark"\]\s*\{[^}]*--lightningcss-dark:\s*initial/);
    expect(css).toMatch(/:root\[data-theme="light"\]\s*\{[^}]*--lightningcss-light:\s*initial/);
  }, 60_000);

  it('is kept up to date in development by reading only what changed', async () => {
    const css = incrementalCss();
    const first = await css.css();
    expect(first).toBe(await buildCss({ minify: false }));
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dash-css-'));
    const file = path.join(dir, 'piece.tsx');
    try {
      // classes the page already uses: nothing to do
      fs.writeFileSync(file, "export const A = () => <div className='text-dim' />;");
      expect(await css.update(file)).toBe(false);
      expect(await css.css()).toBe(first);
      // a new one: the stylesheet gains it, once
      fs.writeFileSync(file, "export const A = () => <div className='text-dim gap-[13.25px]' />;");
      expect(await css.update(file)).toBe(true);
      expect(await css.css()).toContain('13.25px');
      expect(await css.update(file)).toBe(false);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
    // a stylesheet changed: built again in full
    expect(await css.update(CSS_ENTRY)).toBe(true);
    expect(await css.css()).toBe(first);
  }, 60_000);

  it('has no class names built from pieces (Tailwind reads the source text)', () => {
    // e.g. `bg-${color}`: the finished name never appears in the source, so no CSS is made for it
    const piece =
      /['"`\s](bg|text|border|ring|fill|stroke|shadow|from|to|via|w|h|min-w|max-w|min-h|max-h|p[xytrbl]|m[xytrbl]|gap|grid-cols|col-span|row-span|rounded|opacity|z|top|left|right|bottom|inset|translate-[xy]|font|leading|tracking)-\$\{/;
    const found: string[] = [];
    for (const file of sources(WEB)) {
      fs.readFileSync(file, 'utf8')
        .split('\n')
        .forEach((line, i) => {
          if (/^\s*(\/\/|\*)/.test(line)) return;
          if (piece.test(line)) found.push(`${path.relative(WEB, file)}:${i + 1}`);
        });
    }
    expect(found).toEqual([]);
  });

  it('has no utilities glued to a following ${…} (Tailwind would skip them)', async () => {
    // `flex${on ? ' x' : ''}` reads as one word with the expression, so "flex" gets no CSS: put a space before ${
    const { __unstable__loadDesignSystem } = await import('@tailwindcss/node');
    const theme = fs.readFileSync(CSS_ENTRY, 'utf8').replace(/@import '\.\/(base|components)[^;]*;/g, '');
    const ds = await __unstable__loadDesignSystem(theme, { base: path.dirname(CSS_ENTRY) });
    const found: string[] = [];
    for (const file of sources(WEB)) {
      const src = fs.readFileSync(file, 'utf8');
      for (const m of src.matchAll(/([^\s`'"{}]+)\$\{/g)) {
        if (ds.candidatesToCss([m[1]])[0])
          found.push(`${path.relative(WEB, file)}:${src.slice(0, m.index).split('\n').length} ${m[1]}`);
      }
    }
    expect(found).toEqual([]);
  }, 60_000);
});

describe('the fonts', () => {
  it('come with the page: every file the rules name is copied next to them', () => {
    const out = fs.mkdtempSync(path.join(os.tmpdir(), 'fonts-'));
    try {
      const css = buildFonts(out);
      for (const f of FONTS) expect(css).toContain(`font-family: '${f.family}'`);
      expect(css).toContain('font-style: italic');
      expect(css).not.toMatch(/https?:/);
      const urls = [...css.matchAll(/url\(\.\/(fonts\/[\w.-]+)\)/g)].map((m) => m[1] ?? '');
      expect(urls.length).toBeGreaterThan(0);
      for (const u of urls) expect(fs.existsSync(path.join(out, u))).toBe(true);
      expect(fs.existsSync(path.join(out, 'fonts', 'archivo-LICENSE.txt'))).toBe(true);
      expect(fs.existsSync(path.join(out, 'fonts', 'geist-LICENSE.txt'))).toBe(true);
      expect(fs.existsSync(path.join(out, 'fonts', 'cinzel-LICENSE.txt'))).toBe(true);
      // KaTeX's, for formulas in chats (web/math.ts)
      expect(css).toContain('font-family:KaTeX_Main');
      expect(css).not.toMatch(/\.(woff|ttf)\)/);
      expect(fs.existsSync(path.join(out, 'fonts', 'KaTeX_Main-Regular.woff2'))).toBe(true);
      expect(fs.existsSync(path.join(out, 'fonts', 'katex-LICENSE.txt'))).toBe(true);
    } finally {
      fs.rmSync(out, { recursive: true, force: true });
    }
  });

  it('include every chat font Settings > Appearance offers (other than ones on the computer)', () => {
    const onComputer = new Set([
      'Segoe UI',
      'Segoe UI Variable Text',
      'SF Pro Text',
      'Georgia',
      'Times New Roman',
      'Helvetica',
      'Arial',
      'Menlo',
      'Consolas',
    ]);
    const shipped = new Set(FONTS.map((f) => f.family));
    const named = CHAT_FONTS.flatMap((f) => [...f.stack.matchAll(/'([^']+)'/g)].map((m) => m[1] ?? ''));
    expect(named.filter((n) => !onComputer.has(n) && !shipped.has(n))).toEqual([]);
    for (const n of ['Cinzel', 'Geist', 'Google Sans', 'Roboto', 'Inter']) expect(shipped).toContain(n);
  });

  it('are not fetched from outside', () => {
    const html = fs.readFileSync(path.resolve(import.meta.dirname, '../../public/index.html'), 'utf8');
    expect(html).not.toContain('fonts.googleapis.com');
  });
});
