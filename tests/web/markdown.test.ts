// @vitest-environment jsdom
// DOMPurify (the sanitizer) officially supports jsdom, so the real sanitizing path runs here.
import { describe, expect, it } from 'vitest';
import { md } from '../../web/core.ts';

describe('md() on agent output', () => {
  it('renders markdown', () => {
    const el = md('**bold** and `code`');
    expect(el.querySelector('strong')?.textContent).toBe('bold');
    expect(el.querySelector('code')?.textContent).toBe('code');
  });

  it('removes scripts and inline event handlers', () => {
    const el = md('hello <script>alert(1)</script><img src="x" onerror="alert(2)">');
    expect(el.querySelector('script')).toBeNull();
    expect(el.innerHTML).not.toContain('onerror');
    expect(el.textContent).toContain('hello');
  });

  it('opens links in a new tab without giving the page access to the dashboard', () => {
    const a = md('[site](https://example.com)').querySelector('a')!;
    expect(a.target).toBe('_blank');
    expect(a.rel).toBe('noopener');
  });

  it('puts each table in its own box that scrolls sideways', () => {
    const el = md('| a | b |\n| - | - |\n| 1 | 2 |');
    const table = el.querySelector('table')!;
    expect(table.parentElement!.className).toBe('md-table');
    expect(table.querySelectorAll('th')).toHaveLength(2);
  });

  it('drops javascript: links', () => {
    const a = md('[x](javascript:alert(1))').querySelector('a');
    expect(a?.getAttribute('href') ?? '').not.toMatch(/javascript:/i);
  });

  it('keeps a short file name or code word on one line, but lets longer text wrap', () => {
    const el = md(
      'See [mention-text.tsx](https://x/a) and `frame-ancestors`, [intercepts Tab](https://x/b), `' +
        'a'.repeat(50) +
        '`\n\n```\nsome-code\n```',
    );
    const [file, phrase] = [...el.querySelectorAll('a')];
    const [word, long, block] = [...el.querySelectorAll('code')];
    expect(file.classList.contains('whitespace-nowrap')).toBe(true);
    expect(word.classList.contains('whitespace-nowrap')).toBe(true);
    expect(phrase.classList.contains('whitespace-nowrap')).toBe(false);
    expect(long.classList.contains('whitespace-nowrap')).toBe(false);
    expect(block.classList.contains('whitespace-nowrap')).toBe(false);
  });
});

describe('formulas in md()', () => {
  // the formula as MathML reads it (KaTeX draws it twice: MathML for screen readers, spans for the eye)
  const formulas = (el: HTMLElement) => [...el.querySelectorAll('.katex math')].map((m) => m.textContent);

  it('draws a \\[ … \\] block over several lines (as agents often write them)', () => {
    const el = md(
      'A friction ellipse:\n\n\\[\n\\left(\\frac{F_x}{F_{x,\\max}}\\right)^2+\n\\left(\\frac{F_y}{F_{y,\\max}}\\right)^2\n\\leq 1\n\\]\n\nAfter.',
    );
    const display = el.querySelector('.katex-display');
    expect(display).not.toBeNull();
    expect(display!.querySelector('mfrac')).not.toBeNull();
    expect(el.textContent).not.toContain('\\frac');
    expect(el.querySelectorAll('p')).toHaveLength(2);
  });

  it('draws a $$ block, even right under a line of text', () => {
    const el = md('Then:\n$$\nx^2 + y^2\n$$\nafter');
    expect(el.querySelector('.katex-display')).not.toBeNull();
    expect(formulas(el)).toEqual(['x2+y2']);
    expect(el.querySelector('p')!.textContent).toBe('Then:');
  });

  it('draws \\( … \\) and $ … $ inside a line', () => {
    const el = md('Here \\(a^2\\) and $b_1$ meet.');
    expect(formulas(el)).toEqual(['a2', 'b1']);
    expect(el.querySelector('.katex-display')).toBeNull();
    expect(el.querySelector('p')!.textContent).toMatch(/^Here .+ and .+ meet\.$/);
  });

  it('leaves prices and escaped dollars as text', () => {
    for (const text of [
      'It costs $5 and $10.',
      'From $5-$10 a month.',
      'US$5 or US$6, then $x.',
      'A \\$5 fee and \\$x$.',
    ]) {
      const el = md(text);
      expect(el.querySelector('.katex')).toBeNull();
      expect(el.textContent).toContain('$5');
    }
  });

  it('leaves code alone', () => {
    const el = md('`$x$ and \\(y\\)`\n\n```\n$$z$$\n```');
    expect(el.querySelector('.katex')).toBeNull();
    expect(el.querySelector('code')!.textContent).toBe('$x$ and \\(y\\)');
  });

  it('shows TeX it cannot read as the text the agent wrote', () => {
    const el = md('\\[\\frac{1}{\\]');
    expect(el.querySelector('.katex')).toBeNull();
    expect(el.textContent!.trim()).toBe('\\[\\frac{1}{\\]');
  });

  it('keeps an unclosed $$ from swallowing the paragraphs after it', () => {
    const el = md('$$\nx\n\nNext paragraph $$');
    expect(el.querySelector('.katex')).toBeNull();
    expect(el.querySelectorAll('p')).toHaveLength(2);
  });

  it('runs no links or scripts from a formula, and keeps no TeX for screen readers to read twice', () => {
    const el = md('$\\href{javascript:alert(1)}{x}$ \\(\\text{<img src=x onerror=alert(1)>}\\)');
    expect(el.querySelector('a, img, [onerror]')).toBeNull();
    expect(el.innerHTML).not.toMatch(/javascript:/i);
    // (the tag the agent wrote is shown as text; KaTeX keeps its spaces as no-break spaces)
    expect(el.textContent!.replace(/\s/g, ' ')).toContain('<img src=x onerror=alert(1)>');
    expect(md('$x^2$').querySelector('math')!.textContent).toBe('x2');
  });
});

describe('what a message can not do to the page around it', () => {
  it('brings no styles: no <style>, style attribute, class, id or data- mark', () => {
    const el = md(
      'Hi\n\n<style>body{display:none}</style>\n\n<div id="modal-root" class="fixed inset-0 bg-bg" style="position:fixed;inset:0" data-task-id="t1">over everything</div>\n\n<svg><style>*{display:none}</style></svg>',
    );
    expect(el.querySelector('style, [style], [class], [id], [data-task-id]')).toBeNull();
    expect(el.textContent).toContain('over everything');
    expect(el.textContent).not.toContain('display:none');
  });

  it('brings no forms, and only a task list’s boxes, which can’t be ticked', () => {
    const el = md(
      '<form action="https://example.com"><input name="key" placeholder="Paste your key"><button>Save</button></form>\n\n- [x] done\n- [ ] to do',
    );
    expect(el.querySelector('form, button, input:not([type="checkbox"])')).toBeNull();
    const ticks = [...el.querySelectorAll<HTMLInputElement>('input')];
    expect(ticks.map((t) => [t.checked, t.disabled])).toEqual([
      [true, true],
      [false, true],
    ]);
  });

  it('keeps what messages do use: alignment, sizes, details, and the language of a code block', () => {
    const el = md(
      '<div align="center"><img src="/a.png" width="40"></div>\n\n<details open><summary>More</summary>x</details>\n\n| a |\n| :-: |\n| 1 |\n\n```ts\nlet x;\n```',
    );
    expect(el.querySelector('div[align="center"] img[width="40"]')).not.toBeNull();
    expect(el.querySelector('details[open] summary')?.textContent).toBe('More');
    expect(el.querySelector('th')?.getAttribute('align')).toBe('center');
    expect(el.querySelector('pre code')?.className).toBe('language-ts');
  });

  it('keeps the look of formulas, and doesn’t lend it to other HTML', () => {
    const el = md('$\\frac{1}{2}$ <span class="katex" style="position:fixed">x</span> <span data-math="0"></span>');
    expect(el.querySelector('.katex .katex-html [style]')).not.toBeNull();
    expect(el.querySelector('[style*="fixed"]')).toBeNull();
    expect(el.querySelector('[data-math]')).toBeNull();
    // (a formula left over from one message never shows in the next)
    expect(md('<span data-math="0"></span>').querySelector('.katex')).toBeNull();
  });

  it('opens a link inside an SVG in a new tab too', () => {
    const a = md('<svg><a href="https://example.com"><text>x</text></a></svg>').querySelector('a')!;
    expect(a.getAttribute('target')).toBe('_blank');
  });
});
