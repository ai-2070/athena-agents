// A tool call's input, opened: each field by name, a command as it was written (no JSON escapes).
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import type { Root } from 'react-dom/client';
import type { DynamicToolUIPart } from 'ai';
import { afterEach, describe, expect, it } from 'vitest';
import { ToolCard } from '../../web/chat/parts.tsx';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  document.body.innerHTML = '';
});

const draw = async (input: unknown) => {
  const part = {
    type: 'dynamic-tool',
    toolName: 'Bash',
    toolCallId: `t-${Math.random()}`,
    state: 'output-available',
    input,
    output: 'ok',
  } as DynamicToolUIPart;
  const el = document.createElement('div');
  document.body.append(el);
  root = createRoot(el);
  await act(async () => root!.render(<ToolCard part={part} variant="full" busy={false} />));
  return el.querySelector('.tool-input') as HTMLElement | null;
};

describe('a tool call input', () => {
  it('shows a command with its quotes and lines as written', async () => {
    const command = 'cd "/Users/me/Athena Agents" && ls\nadd() { echo "$1"; }';
    const box = await draw({ command, timeout: 120000, description: 'List files' });
    expect(box?.querySelector('pre')?.textContent).toBe(command);
    expect(box?.textContent).not.toContain('\\"');
    const rows = [...(box?.querySelectorAll('dt') ?? [])].map(
      (dt) => `${dt.textContent}=${dt.nextSibling?.textContent}`,
    );
    expect(rows).toEqual(['timeout=120000', 'description=List files']);
  });

  it('shows nested values as JSON, each under its name', async () => {
    const box = await draw({ path: 'a.md', edits: [{ from: 'x', to: 'y' }] });
    expect(box?.querySelector('dt')?.textContent).toBe('path');
    expect(box?.querySelector('pre')?.textContent).toBe(JSON.stringify([{ from: 'x', to: 'y' }], null, 2));
  });
});
