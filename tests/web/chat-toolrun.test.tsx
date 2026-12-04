// Many tool calls in a row: the first three show, the rest fold under "Show N more" (one still running stays in view).
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import type { Root } from 'react-dom/client';
import { afterEach, describe, expect, it } from 'vitest';
import { MessageView } from '../../web/chat/parts.tsx';
import { toUIMessages } from '../../web/chat/messages.ts';
import type { ChatItem } from '../../shared/types.ts';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  document.body.innerHTML = '';
});

const draw = async (items: ChatItem[], busy = false) => {
  const el = document.createElement('div');
  document.body.append(el);
  root = createRoot(el);
  await act(async () =>
    root!.render(
      toUIMessages(items).map((m) => (
        <MessageView key={m.id} m={m} variant="full" busy={busy} streaming={false} dim={false} onSend={() => {}} />
      )),
    ),
  );
  return el;
};

const fetches = (prefix: string, n: number, status: 'done' | 'running' = 'done'): ChatItem[] =>
  Array.from({ length: n }, (_, i) => ({
    type: 'tool' as const,
    id: `${prefix}${i}`,
    name: 'fetch_url',
    args: { url: `https://example.com/${prefix}${i}` },
    result: status === 'done' ? 'ok' : null,
    status,
  }));

const shown = (el: HTMLElement) => [...el.querySelectorAll('details.tool .targ')].map((t) => t.textContent);
const more = (el: HTMLElement) => el.querySelector<HTMLButtonElement>('.tool-more');

describe('a run of tool calls', () => {
  it('shows the first three and folds the rest', async () => {
    const el = await draw([{ type: 'user', text: 'look these up' }, ...fetches('a', 8)]);
    expect(shown(el)).toEqual(['https://example.com/a0', 'https://example.com/a1', 'https://example.com/a2']);
    expect(more(el)?.textContent).toBe('Show 5 more tool calls');
    await act(async () => more(el)!.click());
    expect(shown(el)).toHaveLength(8);
    expect(more(el)?.textContent).toBe('Show fewer');
    await act(async () => more(el)!.click());
    expect(shown(el)).toHaveLength(3);
  });

  it('folds nothing for four calls or fewer', async () => {
    const el = await draw([{ type: 'user', text: 'look these up' }, ...fetches('b', 4)]);
    expect(shown(el)).toHaveLength(4);
    expect(more(el)).toBeNull();
  });

  it('counts each run on its own: text between calls starts a new one', async () => {
    const el = await draw([
      { type: 'user', text: 'look these up' },
      ...fetches('c', 5),
      { type: 'assistant', text: 'Now the second batch.' },
      ...fetches('d', 2),
    ]);
    expect(shown(el)).toHaveLength(5);
    expect([...el.querySelectorAll('.tool-more')].map((b) => b.textContent)).toEqual(['Show 2 more tool calls']);
  });

  it('keeps a call that is still running in view', async () => {
    const el = await draw(
      [{ type: 'user', text: 'look these up' }, ...fetches('e', 6), ...fetches('live', 1, 'running')],
      true,
    );
    expect(shown(el)).toEqual([
      'https://example.com/e0',
      'https://example.com/e1',
      'https://example.com/e2',
      'https://example.com/live0',
    ]);
    expect(more(el)?.textContent).toBe('Show 3 more tool calls');
  });
});
