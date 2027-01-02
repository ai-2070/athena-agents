// A web page as readable Markdown (fetch_url). One pass over the page, always forward: each search goes on from where
// the last one for the same thing stopped, so a broken or hostile page of any size takes time in step with its length
// (this runs on the server's own thread, where nothing could stop it).

const ENTITIES: Record<string, string> = {
  nbsp: ' ',
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  mdash: '—',
  ndash: '–',
  hellip: '…',
  copy: '©',
  reg: '®',
  rsquo: '’',
  lsquo: '‘',
  rdquo: '”',
  ldquo: '“',
};
function decode(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z0-9]+);/gi, (m, e: string) => {
    if (e[0] === '#') {
      const n = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(n) && n > 0 && n < 0x110000 ? String.fromCodePoint(n) : m;
    }
    return ENTITIES[e.toLowerCase()] ?? m;
  });
}
const oneLine = (s: string): string => s.replace(/\s+/g, ' ').trim();

// Left out with everything in them. (Not a form: some sites put the whole page in one.)
const DROPPED = new Set([
  'script',
  'style',
  'noscript',
  'svg',
  'head',
  'nav',
  'footer',
  'aside',
  'iframe',
  'template',
  'select',
  'button',
]);
// A blank line after these
const BLOCKS = new Set(
  'p div tr section article header main ul ol table blockquote dl dt dd figure h1 h2 h3 h4 h5 h6'.split(' '),
);
const HEADING = /^h[1-6]$/;

/** What is being gathered until its closing tag: a heading, a link, a bit of code or a code block. */
interface Frame {
  name: string;
  text: string[];
  href?: string;
}
// What counts inside each (the rest gives only its text)
const inside = (frame: Frame | undefined, name: string): boolean => {
  if (!frame) return true;
  if (frame.name === 'a') return name === 'pre' || HEADING.test(name);
  if (frame.name === 'code') return name === 'a' || name === 'pre' || HEADING.test(name);
  return false;
};

/** Where a link's tag points, as written there; null when it points nowhere (a place to link to). */
function hrefOf(tag: string): string | null {
  const m = /[\s"'/]href\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/i.exec(tag);
  return decode(m?.[1] ?? m?.[2] ?? m?.[3] ?? '').trim() || null;
}

/** The whole address; '' for a link that stays on the page, runs code or writes a mail. */
function linkOf(href: string, base: string): string {
  if (/^(#|javascript:|mailto:)/i.test(href)) return '';
  try {
    return new URL(href, base || undefined).href;
  } catch {
    return href; // kept as written
  }
}

function titleOf(html: string, lower: string): string {
  const from = lower.indexOf('<title');
  const start = from < 0 ? -1 : lower.indexOf('>', from);
  const end = start < 0 ? -1 : lower.indexOf('</title', start);
  return end < 0 ? '' : oneLine(decode(html.slice(start + 1, end)));
}

/** Readable Markdown from a page: headings, lists, links and code kept; scripts, menus and footers left out. */
export function htmlToMarkdown(page: string, base = ''): string {
  // (the code blocks' places are marked with \0)
  const html = page.replaceAll('\0', '');
  // (only A-Z: other letters can change their length)
  const lower = html.replace(/[A-Z]+/g, (x) => x.toLowerCase());
  const nameEnds = (at: number) => !/[a-z0-9:_-]/.test(lower.charAt(at));

  // Where the next of each thing is, kept until the page is read past it. (Only ever asked from further on.)
  const found = new Map<string, number>();
  const next = (what: string, from: number): number => {
    const was = found.get(what);
    if (was !== undefined && was >= from) return was;
    let at = lower.indexOf(what, from);
    // (</nav isn't the end of </navigation)
    if (what[0] === '<') while (at >= 0 && !nameEnds(at + what.length)) at = lower.indexOf(what, at + 1);
    const hit = at < 0 ? Infinity : at;
    found.set(what, hit);
    return hit;
  };
  const after = (at: number): number => Math.min(next('>', at) + 1, html.length);

  const out: string[] = [];
  const code: string[] = [];
  const frames: Frame[] = [];
  const put = (s: string) => void (frames.at(-1)?.text ?? out).push(s);
  const close = () => {
    const f = frames.pop()!;
    const raw = f.text.join('');
    if (f.name === 'pre') return put(`\n\n\0${code.push(raw) - 1}\0\n\n`);
    const text = oneLine(raw);
    if (f.name === 'code') put(text && `\`${text}\``);
    else if (f.name === 'a') put(text && f.href ? `[${text}](${f.href})` : text);
    else if (text) put(`\n\n${'#'.repeat(Number(f.name[1]))} ${text}\n\n`);
  };

  let at = 0;
  while (at < html.length) {
    const open = html.indexOf('<', at);
    if (open < 0) {
      put(decode(html.slice(at)));
      break;
    }
    if (open > at) put(decode(html.slice(at, open)));
    const end = next('>', open);
    // ("<" before anything but a name isn't a tag, nor is one that never ends)
    if (end === Infinity || !/[a-z/!?]/.test(lower.charAt(open + 1))) {
      put('<');
      at = open + 1;
      continue;
    }
    at = end + 1;
    if (lower.startsWith('<!--', open)) {
      const last = next('-->', open + 2);
      if (last !== Infinity) at = last + 3;
      continue;
    }
    const closing = lower[open + 1] === '/';
    // (a name is short: no more of the tag is looked at)
    const name = /^[a-z][a-z0-9:_-]*/.exec(lower.slice(open + (closing ? 2 : 1), open + 40))?.[0] ?? '';
    const frame = frames.at(-1);
    if (closing) {
      const which = frames.findLastIndex((f) => f.name === name);
      if (which >= 0) while (frames.length > which) close();
      else if (!frame && (name === 'td' || name === 'th')) put(' | ');
      else if (!frame && BLOCKS.has(name)) put('\n\n');
      continue;
    }
    if (DROPPED.has(name)) {
      if (name === 'svg' && html[end - 1] === '/') continue;
      const last = next(`</${name}`, at);
      if (last !== Infinity) at = after(last);
      // (a page cut in the middle of a script: none of it is text)
      else if (name === 'script' || name === 'style') at = html.length;
      continue;
    }
    if (!inside(frame, name)) continue;
    if (name === 'a' || name === 'code' || name === 'pre' || HEADING.test(name)) {
      const href = name === 'a' ? hrefOf(html.slice(open, end)) : undefined;
      if (href === null) continue;
      // (one that isn't closed gathers nothing: the rest of the page would be in it)
      if (next(`</${name}`, at) !== Infinity) frames.push({ name, text: [], href: href && linkOf(href, base) });
    } else if (!frame && name === 'li') put('\n- ');
    else if (!frame && name === 'br') put('\n');
  }
  while (frames.length) close();

  const title = titleOf(html, lower);
  const text = out
    .join('')
    .split('\n')
    .map((l) => l.replace(/[ \t\u00A0]+/g, ' ').trim())
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
    .replace(/\0(\d+)\0/g, (_, i: string) => `\`\`\`\n${code[Number(i)]!.replace(/^\n+/, '').trimEnd()}\n\`\`\``);
  return (title ? `Title: ${title}\n\n` : '') + text;
}
