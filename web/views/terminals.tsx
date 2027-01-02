// Live terminals: PowerShell, Claude Code, Hermes, Orca, or any Claude Code / Hermes agent.
// The page is React; each terminal is xterm, talking to the server over a WebSocket.
import { Button } from '../ui/button.tsx';
import { Dot } from '../ui/marks.tsx';
import { Plate } from '../ui/surface.tsx';
import { useEffect, useState } from 'react';
import { attempt, navigate } from '../core.ts';
import { rpc } from '../client/rpc.ts';
import { Icon, reactPage, useAppState } from '../ui/react.tsx';
import { SelectControl } from '../ui/select.tsx';
import { ProgramGlyph } from '../ui/programmark.tsx';
import { XTerm } from '../terminalview.tsx';
import type { Terminal as TerminalInfo } from '../../shared/types.ts';

export { terminalTheme } from '../terminalview.tsx';

/** What POST /api/terminals takes. */
interface OpenTerminal {
  kind: 'shell' | 'command' | 'agent';
  command?: string;
  args?: string[];
  title?: string;
  agentId?: string;
}

async function open(body: OpenTerminal): Promise<void> {
  const t = await attempt(() => rpc.terminals.create(body));
  if (t) navigate(`#/terminals/${t.id}`);
}

/** Which terminal to show: the one asked for if it exists, the launcher for "new", else the first one. */
export function pickTerminal(asked: string | undefined, list: readonly Pick<TerminalInfo, 'id'>[]): string | null {
  if (asked === 'new') return null;
  if (asked && list.some((t) => t.id === asked)) return asked;
  return list[0]?.id || null;
}

// a tab; under the open one runs a Greek key in the accent, as under the tabs elsewhere
const TAB_SHAPE =
  'relative flex items-center gap-2.5 px-4 pt-3 pb-3.5 cursor-pointer text-[13px] leading-[normal] font-medium whitespace-nowrap';
const TAB = `${TAB_SHAPE} text-dim hover:bg-ink/5 hover:text-ink`;
const TAB_ON = `${TAB_SHAPE} text-ink`;
const Mark = () => <span aria-hidden="true" className="meander absolute inset-x-0 bottom-0 bg-accent" />;

function TerminalsPage({ asked }: { asked?: string }) {
  const data = useAppState();
  // the app state as it was when the page opened: it may not have a terminal just opened yet
  const [opened] = useState(() => data);
  const [first, setFirst] = useState<TerminalInfo[] | null>(null);
  useEffect(
    () =>
      void rpc.terminals
        .list()
        .then(setFirst)
        .catch(() => setFirst([])),
    [],
  );
  if (!first) return null;
  // the live list once the app state has it (terminals opening and closing elsewhere)
  const list = data?.terminals || first;
  // which one shows: by the live list once the app state has changed since the page opened (a
  // terminal closed here goes), by the first list until then
  const live = data !== opened && data?.terminals ? data.terminals : null;
  const current = pickTerminal(asked, live || (first.length ? first : list));
  const close = async (id: string) => {
    await attempt(() => rpc.terminals.close({ id }));
    if (current === id) navigate('#/terminals');
  };
  return (
    <div className="flex flex-col h-[calc(var(--spacing-window)-var(--spacing-topbar))]">
      <nav
        className="flex flex-none gap-1 overflow-x-auto border-b border-line bg-panel px-6 max-md:px-2"
        aria-label="Terminals"
      >
        {list.map((t) => (
          <div key={t.id} className={t.id === current ? TAB_ON : TAB}>
            <a
              className="flex items-center gap-2 text-inherit"
              href={`#/terminals/${t.id}`}
              aria-current={t.id === current ? 'page' : undefined}
            >
              <Dot tone={t.exited ? 'off' : 'on'} />
              {t.title}
            </a>
            <button
              type="button"
              className="-mr-1.5 grid size-5 cursor-pointer place-items-center rounded-ctl text-[11px] text-faint hover:bg-ink/6 hover:text-red"
              title="Close"
              aria-label={`Close ${t.title}`}
              onClick={() => void close(t.id)}
            >
              ✕
            </button>
            {t.id === current ? <Mark /> : null}
          </div>
        ))}
        <div className={!current ? TAB_ON : TAB}>
          <a
            className="flex items-center gap-2 text-inherit"
            href="#/terminals/new"
            aria-current={!current ? 'page' : undefined}
          >
            + New
          </a>
          {!current ? <Mark /> : null}
        </div>
      </nav>
      {current ? <XTerm key={current} id={current} /> : <Launcher />}
    </div>
  );
}

function Launcher() {
  const data = useAppState();
  const agents = (data?.agents || []).filter((a) => a.engine !== 'eve');
  const [agentId, setAgentId] = useState(agents[0]?.id || '');
  if (!data) return null;
  const e = data.engines;
  // mark: the program whose logo it shows (as in Settings › Programs); none is a plain shell
  const card = (title: string, about: string, body: OpenTerminal, mark?: string) => (
    <button
      key={title}
      type="button"
      className="glass-plate term-card flex w-full cursor-pointer items-start gap-4 rounded-box p-5 text-left [font:inherit] text-inherit transition-colors hover:bg-panel-2"
      onClick={() => void open(body)}
    >
      <span
        aria-hidden="true"
        className="grid size-10 flex-none place-items-center rounded-ctl border border-line bg-panel-2 text-ink"
      >
        {mark ? <ProgramGlyph id={mark} size={20} /> : <Icon name="terminal" size={20} />}
      </span>
      <span className="flex min-w-0 flex-col gap-1.5">
        <span className="card-title">{title}</span>
        <span className="card-sub">{about}</span>
      </span>
    </button>
  );
  return (
    <div className="min-h-0 flex-1 overflow-y-auto">
      <div className="max-w-300 px-10 pt-9 pb-dock max-md:px-5">
        <p className="lede">
          Open a real terminal right here. Everything keeps running when you switch pages; come back any time.
        </p>
        <div className="cards">
          {card('PowerShell', 'A normal shell in your user folder.', { kind: 'shell' })}
          {e['claude-code'].installed
            ? card(
                'Claude Code',
                'Plain interactive Claude Code session.',
                { kind: 'command', command: 'claude', title: 'Claude Code' },
                'claude-code',
              )
            : null}
          {e.hermes.installed
            ? card(
                'Hermes',
                'Interactive Hermes (default profile).',
                { kind: 'command', command: 'hermes', title: 'Hermes' },
                'hermes',
              )
            : null}
          {e.pi?.installed
            ? card('pi', 'Interactive pi coding agent.', { kind: 'command', command: 'pi', title: 'pi' }, 'pi')
            : null}
          {e.omp?.installed
            ? card(
                'oh-my-pi',
                'Interactive oh-my-pi (omp).',
                { kind: 'command', command: 'omp', title: 'oh-my-pi' },
                'omp',
              )
            : null}
          {e.openclaw?.installed
            ? card(
                'OpenClaw',
                "OpenClaw's chat screen (through its Gateway).",
                { kind: 'command', command: 'openclaw', args: ['tui'], title: 'OpenClaw' },
                'openclaw',
              )
            : null}
          {e.opencode?.installed
            ? card(
                'opencode',
                'Interactive opencode.',
                { kind: 'command', command: 'opencode', args: ['--standalone'], title: 'opencode' },
                'opencode',
              )
            : null}
          {card(
            'Orca',
            'Orca CLI: status, worktrees, agent sessions.',
            { kind: 'command', command: 'orca', args: ['status'], title: 'Orca' },
            'orca',
          )}
        </div>
        {agents.length ? (
          <Plate className="mt-8 rounded-box p-6">
            <div className="panel-head">
              <h2>Open an agent in a terminal</h2>
            </div>
            <p className="hint">
              Runs the agent interactively with its instructions, model, tools and MCP servers. Great for long hands-on
              sessions.
            </p>
            {agents.find((a) => a.id === agentId)?.engine === 'openclaw' ? (
              <p className="hint openclaw-note mt-2">
                An OpenClaw agent opens in OpenClaw's own chat screen, with that OpenClaw agent's own instructions, not
                the ones set here.
              </p>
            ) : null}
            <div className="flex flex-wrap items-center gap-3 mt-4">
              <div className="w-75">
                <SelectControl
                  aria-label="Agent"
                  value={agentId}
                  onChange={setAgentId}
                  options={agents.map((a) => ({ value: a.id, label: `${a.emoji || ''} ${a.name}` }))}
                />
              </div>
              <Button onClick={() => void open({ kind: 'agent', agentId })}>Open</Button>
            </div>
          </Plate>
        ) : null}
      </div>
    </div>
  );
}

export const flush = true;
export const title = () => 'Terminals';
export const { render, unmount } = reactPage((params) => <TerminalsPage asked={params[0]} />);
