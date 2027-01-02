// Formulas in Markdown: $$…$$ and \[…\] on their own lines or inside text, \(…\) and $…$ inside text, drawn by
// KaTeX. Marked alone reads \[ as an escaped [ and leaves the TeX as a pile of backslashes.
import katex from 'katex';
import type { TokenizerAndRendererExtension, Tokens } from 'marked';

// (no blank line inside a formula: an unclosed $$ must not swallow the paragraphs after it)
const BODY = String.raw`((?:(?!\n[ \t]*\n)[\s\S])+?)`;
const BLOCK = [
  new RegExp(String.raw`^ {0,3}\$\$${BODY}\$\$[ \t]*(?:\n|$)`),
  new RegExp(String.raw`^ {0,3}\\\[${BODY}\\\][ \t]*(?:\n|$)`),
];
// where a block formula may start, so a paragraph above it stops there
const BLOCK_START = /(?:^|\n) {0,3}(?:\$\$|\\\[)/;

const INLINE_DISPLAY = [new RegExp(String.raw`^\$\$${BODY}\$\$`), new RegExp(String.raw`^\\\[${BODY}\\\]`)];
const INLINE = new RegExp(String.raw`^\\\(${BODY}\\\)`);
// $…$ as Pandoc reads it, so prices stay text ("$5 and $10", "$5-$10"): no space just inside either $, and no
// digit just after the closing one (and, checked in start(), no letter or digit just before the opening one)
const DOLLAR = /^\$(?![\s$])((?:\\[\s\S]|[^\\$\n])+?)(?<=\S)\$(?!\d)/;
const INLINE_START = /\$|\\[([]/g;

interface MathToken extends Tokens.Generic {
  type: 'math';
  raw: string;
  text: string;
  display: boolean;
}

const escapeHtml = (s: string): string =>
  s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] ?? c);

/** A formula as HTML; TeX that KaTeX can't read stays as the text the agent wrote. */
export function renderMath(tex: string, display: boolean, raw: string): string {
  try {
    const html = katex.renderToString(tex.trim(), {
      displayMode: display,
      throwOnError: true,
      // agent output: no \href, \includegraphics or the like, and no macro that expands without end
      trust: false,
      strict: 'ignore',
      maxExpand: 1000,
      output: 'htmlAndMathml',
    });
    // the sanitizer drops <semantics> and <annotation> but would keep the TeX inside, for screen readers to read
    // after the formula (the TeX is escaped, so it holds no </annotation>)
    return html
      .replace(/<annotation encoding="application\/x-tex">[\s\S]*?<\/annotation>/g, '')
      .replace(/<\/?semantics>/g, '');
  } catch {
    return display ? `<p>${escapeHtml(raw)}</p>` : escapeHtml(raw);
  }
}

/** Formulas drawn by the parse going on now. The Markdown gets an empty <span data-math="n"> for each, which md()
 *  fills in once the rest is sanitized: the sanitizer takes style and class off what an agent wrote, and KaTeX's
 *  formulas need theirs. */
let drawn: string[] = [];
const keep = (html: string): string => `<span data-math="${drawn.push(html) - 1}"></span>`;
/** The formulas since the last call, and starts afresh. */
export const takeMath = (): string[] => {
  const all = drawn;
  drawn = [];
  return all;
};

const token = (raw: string, text: string, display: boolean): MathToken => ({ type: 'math', raw, text, display });

export function mathExtension(): TokenizerAndRendererExtension[] {
  return [
    {
      name: 'mathBlock',
      level: 'block',
      start(src) {
        const m = BLOCK_START.exec(src);
        return m ? m.index + (m[0].startsWith('\n') ? 1 : 0) : undefined;
      },
      tokenizer(src) {
        for (const re of BLOCK) {
          const m = re.exec(src);
          if (m?.[1]?.trim()) return { ...token(m[0], m[1], true), type: 'mathBlock' };
        }
        return undefined;
      },
      renderer: (t) => `${keep(renderMath(String(t.text), true, String(t.raw).trim()))}\n`,
    },
    {
      name: 'math',
      level: 'inline',
      start(src) {
        for (const m of src.matchAll(INLINE_START)) {
          // a backslash before it: \$ is a plain dollar, \\( a line break and a bracket
          const before = m.index > 0 ? (src[m.index - 1] ?? '') : '';
          if (before === '\\') continue;
          // a letter or digit before a $: a price in another currency (US$5), not a formula
          if (m[0] === '$' && /[\p{L}\p{N}]/u.test(before)) continue;
          if (match(src.slice(m.index))) return m.index;
        }
        return undefined;
      },
      tokenizer: (src) => match(src),
      renderer: (t) => keep(renderMath(String(t.text), t.display === true, String(t.raw))),
    },
  ];
}

function match(src: string): MathToken | undefined {
  const c = src[0];
  if (c !== '$' && c !== '\\') return undefined;
  for (const re of INLINE_DISPLAY) {
    const m = re.exec(src);
    if (m?.[1]?.trim()) return token(m[0], m[1], true);
  }
  const m = INLINE.exec(src) ?? DOLLAR.exec(src);
  return m?.[1]?.trim() ? token(m[0], m[1], false) : undefined;
}
