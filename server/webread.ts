// fetch_url's reading: a page as Markdown, in parts, kept for a while so the next part isn't downloaded again.
import { agentFetch } from './agentfetch.ts';
import { htmlToMarkdown } from './htmlmarkdown.ts';

export const PAGE_CHARS = 20_000;
export const PAGE_MAX_CHARS = 50_000;
const BODY_BYTES = 5 * 1024 * 1024;
const KEPT_MS = 10 * 60_000;
const KEPT_PAGES = 20;

export interface Page {
  status: number;
  url: string;
  type: string;
  text: string;
  /** The body went past the byte limit and was cut there. */
  cut: boolean;
}

const pages = new Map<string, { at: number; page: Page }>();

/** The page for this reader (a run, or an agent outside one). It is kept for ten minutes for its next parts (further);
 *  read from the start it is fetched again: it may have changed, or the site is back. An error is never kept. */
export async function readPage(url: string, reader: string, signal?: AbortSignal, further = false): Promise<Page> {
  const key = `${reader}\n${url}`;
  const kept = pages.get(key);
  if (further && kept && Date.now() - kept.at < KEPT_MS) return kept.page;
  // (never the dashboard itself, not even through a redirect)
  const { res, url: final } = await agentFetch(url, {
    headers: { 'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) athena-agents/1.6.0' },
    signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(30000)]) : AbortSignal.timeout(30000),
  });
  const type = res.headers.get('content-type') || '';
  const { text, cut } = await bodyText(res, type);
  const page: Page = {
    status: res.status,
    url: final,
    type,
    cut,
    text: /html/i.test(type) ? htmlToMarkdown(text, final) : text,
  };
  if (!isText(type) && type) page.text = `This is a ${type.split(';')[0]} file, not text: fetch_url reads text only.`;
  pages.delete(key);
  if (res.ok) pages.set(key, { at: Date.now(), page });
  for (const k of pages.keys()) if (pages.size > KEPT_PAGES) pages.delete(k);
  return page;
}

/** One part of a page's text, with where the next part starts. */
export function pagePart(page: Page, offset = 0, max = PAGE_CHARS): string {
  const most = Math.min(Math.max(1000, Math.floor(Number(max) || PAGE_CHARS)), PAGE_MAX_CHARS);
  const start = Math.min(Math.max(0, Math.floor(Number(offset) || 0)), page.text.length);
  const end = Math.min(page.text.length, start + most);
  const head = `HTTP ${page.status} ${page.url}`;
  const note = [
    start > 0 || end < page.text.length
      ? `Characters ${start}-${end} of ${page.text.length}.${end < page.text.length ? ` Continue with offset ${end}.` : ''}`
      : '',
    page.cut ? `The page is larger than ${BODY_BYTES / 1024 / 1024} MB: only its start was read.` : '',
  ]
    .filter(Boolean)
    .join(' ');
  return `${head}\n\n${page.text.slice(start, end)}${note ? `\n\n[${note}]` : ''}`;
}

const isText = (type: string): boolean =>
  /^(text\/|application\/(json|xml|xhtml|rss|atom|javascript|ld\+json|[\w.+-]*\+(json|xml)))/i.test(type);

/** A page's bytes as text, in the encoding it says it is in: a mark at its start, the site's header, then the page. One
 *  that says nothing and isn't UTF-8 is read as Western European, as browsers do. cut: its last letter may be half. */
export function pageTextOf(bytes: Uint8Array, type: string, cut = false): string {
  const read = (encoding: string, fatal = false): string | null => {
    try {
      // (the site says which: any name can come)
      const named = encoding as ConstructorParameters<typeof TextDecoder>[0];
      return new TextDecoder(named, { fatal }).decode(bytes, { stream: cut });
    } catch {
      return null; // an encoding nobody knows, or bytes that aren't in it
    }
  };
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return read('utf-16le')!;
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return read('utf-16be')!;
  if (bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) return read('utf-8')!;
  const start = /html|xml/i.test(type) ? new TextDecoder('latin1').decode(bytes.subarray(0, 4096)) : '';
  const inPage =
    /<meta\b[^>]{0,500}?\bcharset\s*=\s*["']?\s*([\w:.-]+)/i.exec(start)?.[1] ??
    /^\s*<\?xml\b[^>]{0,500}?\bencoding\s*=\s*["']([\w:.-]+)/i.exec(start)?.[1];
  const said =
    /\bcharset\s*=\s*["']?\s*([\w:.-]+)/i.exec(type)?.[1] ??
    // (a page that could say so in plain letters isn't UTF-16)
    (inPage && /^utf-?16/i.test(inPage) ? 'utf-8' : inPage);
  return (said && read(said)) || (read('utf-8', true) ?? read('windows-1252')!);
}

async function bodyText(res: Response, type: string): Promise<{ text: string; cut: boolean }> {
  if (!res.body) return { text: '', cut: false };
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  let cut = false;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    size += value.length;
    if (size >= BODY_BYTES) {
      cut = true;
      await reader.cancel().catch(() => {});
      break;
    }
  }
  const all = new Uint8Array(Math.min(size, BODY_BYTES));
  let at = 0;
  for (const c of chunks) {
    const part = c.subarray(0, Math.min(c.length, all.length - at));
    all.set(part, at);
    at += part.length;
    if (at >= all.length) break;
  }
  return { text: pageTextOf(all, type, cut), cut };
}

/** For tests. */
export function forgetPages(): void {
  pages.clear();
}
