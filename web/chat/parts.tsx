// How a chat message's parts look (Vercel AI SDK UI message parts), in every chat view: text as
// markdown (or a Rich answer as live components), tool calls you can open (input, result, images),
// file previews with Show in Explorer / Finder, and our own rows (COMPACTED marks, errors, notes).
// Sizes: full (the chat page), compact (the floating window), mini (the Station panel, team turns).
import {
  Component,
  Suspense,
  createContext,
  lazy,
  memo,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import type { ReactNode } from 'react';
import type { DynamicToolUIPart } from 'ai';
import { md, lightbox } from '../core.ts';
import { Button } from '../ui/button.tsx';
import { Dot } from '../ui/marks.tsx';
import { ReportLine, splitReport } from '../ui/report.tsx';
import { compactionMark } from '../compactmark.ts';
import { filePreviews } from '../filepreview.tsx';
import { findFileMentions } from '../mentions.ts';
import { readOutput, readUser, toolBase } from './messages.ts';
import { ChatProject } from './project.ts';
import { fileSrc } from '../client/connection.ts';
import { Avatar, useAppState } from '../ui/react.tsx';
import { useProjectAgents } from '../projectagents.ts';
import { findAgent } from '../../shared/agentref.ts';
import { QuestionCard, projectQuestions, questionFor } from '../questions.tsx';
import type { QuestionOwner } from '../questions.tsx';
import type { ChatMessage, ChatPart } from './messages.ts';
import type { CompactionItem, RecalledMemory } from '../../shared/types.ts';
import { openRecalled } from '../memories.tsx';

const RichAnswer = lazy(() => import('./rich.tsx'));

/** The Rich answers' library is big and loads on its own: if it can't (or throws), the answer's own text shows
 *  in its place, instead of the whole chat going blank. */
class RichGuard extends Component<{ fallback: ReactNode; children: ReactNode }, { failed: boolean }> {
  override state = { failed: false };
  static getDerivedStateFromError(): { failed: boolean } {
    return { failed: true };
  }
  override render(): ReactNode {
    return this.state.failed ? this.props.fallback : this.props.children;
  }
}

// A message's look in the floating window (compact) and the Station panel / team turns (mini); the chat
// page's messages are the shared msg pieces. A message drawn again (scrolled back to) doesn't rise in again.
const AC =
  'max-w-[88%] rounded-[12px] px-4 py-3 text-[14px] leading-[1.6] animate-[rise-in_0.2s_ease-out] in-[.again]:animate-none';
const AC_AGENT =
  'font-chat self-start text-[14px] leading-[1.6] animate-[rise-in_0.2s_ease-out] in-[.again]:animate-none';
const AC_USER = `${AC} font-chat self-end border border-line bg-panel-2 whitespace-pre-wrap`;
const AC_ERR = `${AC} self-stretch border border-[color-mix(in_srgb,var(--color-red)_40%,var(--color-line))] text-red`;
// (Markdown: no space above the first block or below the last)
const AC_TEXT = '[&>:first-child]:mt-0 [&>:last-child]:mb-0';
const ST = 'st-msg text-[13.5px] leading-[1.6] wrap-anywhere';
const ST_ASSISTANT = `${ST} assistant font-chat [&_p]:mb-2 [&_pre]:max-h-45`;
const ST_USER = `${ST} user font-chat self-end max-w-[90%] border border-line bg-panel-2 rounded-[12px] px-3 py-2 whitespace-pre-wrap`;
const ST_ERR = `${ST} text-red`;
const ST_CMP =
  'st-msg cmp self-stretch border-t border-dashed border-line-2 pt-2 text-center text-[12px] leading-[normal] text-faint wrap-anywhere';

export type Variant = 'full' | 'compact' | 'mini';

// what a stopped run says (chats saved before stops were marked say only this)
const STOP_LINES = new Set(['Stopped.', 'Stopped to take your new message.']);

/** A piece of the page built with plain DOM (approval cards, the COMPACTED mark, file previews…). */
export const Dom = memo(
  function Dom({ make, deps, className }: { make: () => Node | null; deps: readonly unknown[]; className?: string }) {
    const ref = useRef<HTMLDivElement>(null);
    useEffect(() => {
      const node = make();
      ref.current?.replaceChildren(...(node ? [node] : []));
    }, deps);
    return <div ref={ref} className={className} style={className ? undefined : { display: 'contents' }} />;
  },
  (a, b) =>
    a.className === b.className && a.deps.length === b.deps.length && a.deps.every((d, i) => Object.is(d, b.deps[i])),
);

export const Markdown = memo(function Markdown({ text, className }: { text: string; className: string }) {
  // (md() is marked + DOMPurify, as everywhere in the dashboard)
  const html = useMemo(() => md(text).innerHTML, [text]);
  // eslint-disable-next-line react/no-danger -- md() sanitizes with DOMPurify
  return <div className={`md ${className}`} dangerouslySetInnerHTML={{ __html: html }} />;
});

export function Previews({ paths, small }: { paths: readonly string[]; small?: boolean }) {
  const project = useContext(ChatProject);
  const key = paths.join('\n');
  if (!paths.length) return null;
  return <Dom make={() => filePreviews(paths, { compact: small, project })} deps={[key, small, project]} />;
}

/** OpenUI Lang (a Rich answer) rather than markdown: it starts with a statement ("root = Card(…)", or
 *  another name = Component(…)) and has a root. Markdown that shows an example after some prose is not. */
export const isRichCode = (text: string): boolean =>
  /^\s*[A-Za-z_]\w*\s*=\s*[A-Z]\w*\(/.test(text) && /^\s*root\s*=\s*[A-Z]\w*\(/m.test(text);

/** An image that opens big: a button to the keyboard (Enter / Space) and to screen readers. */
function ZoomImg({ src, label }: { src: string; label: string }) {
  return (
    <img
      src={src}
      alt={label}
      role="button"
      tabIndex={0}
      aria-label={`Show ${label} bigger`}
      onClick={() => lightbox(src)}
      onKeyDown={(e) => {
        if (e.key !== 'Enter' && e.key !== ' ') return;
        e.preventDefault();
        lightbox(src);
      }}
    />
  );
}

const brief = (input: unknown): string =>
  input && typeof input === 'object'
    ? Object.values(input as Record<string, unknown>)
        .filter((v) => typeof v === 'string')
        .join(' · ')
        .slice(0, 140)
    : typeof input === 'string'
      ? input.slice(0, 140)
      : '';

// the tool calls you opened: a long chat draws a message again when you scroll back to it, still open
const openTools = new Set<string>();

/** Who each ask_agent handle in the chat went to (handle → agent), for await_agent (handoffsIn in messages.ts). */
export const Handoffs = createContext<ReadonlyMap<string, string>>(new Map());

/** An agent a tool call is about: its icon and name (as named, when it can't be found). */
function AgentTag({ name }: { name: string }) {
  const project = useContext(ChatProject);
  const ours = useAppState()?.agents;
  const theirs = useProjectAgents(project);
  const found = findAgent((project ? theirs : ours) || [], name);
  const agent = 'agent' in found ? found.agent : null;
  return (
    <span className="tool-agent inline-flex min-w-0 items-center gap-1.5 align-middle font-sans text-dim [&_.avatar]:size-4.5 [&_.avatar]:rounded-[5px] [&_.avatar]:text-[10px]">
      {agent ? <Avatar agent={agent} project={project} /> : null}
      <span className="truncate">{agent?.name || name.replace(/\s*\[[^\]]+\]$/, '')}</span>
    </span>
  );
}

/** The summary's text after the tool's name: the agents for ask_agent and await_agent, else what it was about. */
function ToolAbout({ part }: { part: DynamicToolUIPart }) {
  const handoffs = useContext(Handoffs);
  const base = toolBase(part.toolName);
  const input = (part.input && typeof part.input === 'object' ? part.input : {}) as {
    agent?: unknown;
    message?: unknown;
    handle?: unknown;
    handles?: unknown;
  };
  if (base === 'ask_agent' && typeof input.agent === 'string' && input.agent.trim()) {
    const message = typeof input.message === 'string' ? input.message.slice(0, 140) : '';
    return (
      <span className="targ">
        <AgentTag name={input.agent} />
        {message ? ` · ${message}` : null}
      </span>
    );
  }
  if (base === 'await_agent') {
    const ids =
      Array.isArray(input.handles) && input.handles.length
        ? input.handles.map(String)
        : typeof input.handle === 'string' && input.handle
          ? [input.handle]
          : [];
    const names = ids.map((id) => handoffs.get(id));
    // (one it can't place, such as a handle from before a Clear memory: the handle, as before)
    if (ids.length && names.every((n): n is string => !!n)) {
      return (
        <span className="targ inline-flex items-center gap-2.5">
          {[...new Set(names)].map((n) => (
            <AgentTag key={n} name={n} />
          ))}
        </span>
      );
    }
  }
  return <span className="targ">{brief(part.input)}</span>;
}

const json = (v: unknown): string => {
  try {
    return JSON.stringify(v, null, 2) ?? String(v);
  } catch {
    return String(v);
  }
};

/** A field short enough for one line, next to its name. */
const isShort = (v: unknown): boolean =>
  v == null ||
  typeof v === 'number' ||
  typeof v === 'boolean' ||
  (typeof v === 'string' && v.length <= 80 && !v.includes('\n'));

/** A tool call's input as it was written: each field by name, text as text (a command keeps its quotes and
 *  lines, not JSON's \" and \n). Short fields share a list; long text and nested values get a box each. */
function ToolInput({ input }: { input: unknown }) {
  if (typeof input === 'string') return <pre>{input}</pre>;
  if (!input || typeof input !== 'object' || Array.isArray(input)) return <pre>{json(input ?? {})}</pre>;
  const fields = Object.entries(input as Record<string, unknown>);
  if (!fields.length) return <div className="hint">(none)</div>;
  const short = fields.filter(([, v]) => isShort(v));
  const long = fields.filter(([, v]) => !isShort(v));
  return (
    <div className="tool-input">
      {short.length ? (
        <dl className="my-2.5 grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1 font-mono text-[12px] leading-[1.5]">
          {short.map(([k, v]) => (
            <div key={k} className="contents">
              <dt className="text-faint">{k}</dt>
              <dd className="m-0 wrap-anywhere text-ink">{typeof v === 'string' ? v : String(v)}</dd>
            </div>
          ))}
        </dl>
      ) : null}
      {long.map(([k, v]) => (
        <div key={k}>
          <div className="mt-2.5 font-mono text-[12px] text-faint">{k}</div>
          <pre className="mt-1">{typeof v === 'string' ? v : json(v)}</pre>
        </div>
      ))}
    </div>
  );
}

/** A tool call: its name and what it was about, opening to its input and result (and images below). */
export function ToolCard({
  part,
  variant,
  busy,
  owner,
}: {
  part: DynamicToolUIPart;
  variant: Variant;
  busy: boolean;
  owner?: QuestionOwner | null;
}) {
  const [open, setOpen] = useState(() => openTools.has(part.toolCallId));
  const done = part.state === 'output-available' || part.state === 'output-error';
  const failed = part.state === 'output-error';
  const out = part.state === 'output-available' ? readOutput(part.output) : null;
  // (a tool's images are saved in the chat's project: a pane of another project shows them from there)
  const project = useContext(ChatProject);
  const images = (out?.images || []).map((src) => fileSrc(src, project));
  const running = !done && busy;
  const mark = running ? (
    <Dot tone="busy" />
  ) : failed ? (
    <span className="text-red">✕</span>
  ) : done ? (
    <span className="text-ok">✓</span>
  ) : (
    <span className="text-faint">·</span>
  );
  const small = variant !== 'full';
  // ask_user while the agent waits: answer right here (it's in the Outbox too). A chat of a project that isn't open
  // looks in that project's questions (a copied project's have the same agents and chats), and answers there.
  const waits = part.toolName === 'ask_user' && !done;
  const ours = useAppState()?.questions;
  const theirs = projectQuestions.use(waits ? project : undefined);
  const question = waits ? questionFor(project ? theirs : ours, part.input, owner) : null;
  return (
    <div className={small ? 'flex flex-col gap-1.5' : 'flex flex-col gap-2'}>
      {question ? <QuestionCard q={question} place="chat" project={project} /> : null}
      <details
        className={`tool${failed ? ' error' : ''}${small ? ' small [&>summary]:px-3 [&>summary]:py-2' : ''}`}
        open={open}
        onToggle={(e) => {
          const now = e.currentTarget.open;
          if (now) openTools.add(part.toolCallId);
          else openTools.delete(part.toolCallId);
          setOpen(now);
        }}
      >
        <summary>
          {mark}
          <span className="tname">{part.toolName}</span>
          <ToolAbout part={part} />
        </summary>
        <div className="tbody">
          <div className="label">Input</div>
          <ToolInput input={part.input} />
          {done ? (
            <>
              <div className="label">{failed ? 'Error' : 'Result'}</div>
              <pre>{failed ? part.errorText : out?.text || '(empty)'}</pre>
            </>
          ) : (
            <div className="hint">{running ? 'Running…' : 'Did not finish.'}</div>
          )}
        </div>
      </details>
      {images.length ? (
        <div
          className={
            small
              ? 'flex w-full gap-2 [&_img]:size-20 [&_img]:rounded-ctl [&_img]:border [&_img]:border-line-2 [&_img]:object-cover'
              : 'tool-images'
          }
        >
          {images.slice(0, small ? 6 : 24).map((src, i) => (
            <ZoomImg key={src} src={src} label={`${part.toolName} image ${i + 1}`} />
          ))}
        </div>
      ) : null}
    </div>
  );
}

// a run of tool calls shows this many; the rest fold under "Show N more"
const TOOLS_SHOWN = 2;
// the runs you unfolded (by their first call), still open when a long chat draws the message again
const openRuns = new Set<string>();

const isDone = (p: DynamicToolUIPart): boolean => p.state === 'output-available' || p.state === 'output-error';

/** Back-to-back tool calls: the first few, then the rest on request. A new call folds right away (showing it
 *  while it runs, then folding it, made the chat jump); the button's dot says one is running. Only a question
 *  waiting for your answer stays out, since you answer it there. */
function ToolRun({
  parts,
  variant,
  busy,
  owner,
}: {
  parts: readonly DynamicToolUIPart[];
  variant: Variant;
  busy: boolean;
  owner?: QuestionOwner | null;
}) {
  const id = parts[0]?.toolCallId ?? '';
  const [all, setAll] = useState(() => openRuns.has(id));
  const card = (p: DynamicToolUIPart) => (
    <ToolCard key={p.toolCallId} part={p} variant={variant} busy={busy} owner={owner} />
  );
  const toggle = (now: boolean) => {
    if (now) openRuns.add(id);
    else openRuns.delete(id);
    setAll(now);
  };
  const asks = (p: DynamicToolUIPart) => p.toolName === 'ask_user' && !isDone(p);
  const rest = parts.slice(TOOLS_SHOWN);
  const hidden = rest.filter((p) => !asks(p));
  if (!hidden.length) return <>{parts.map(card)}</>;
  const working = busy && hidden.some((p) => !isDone(p));
  const more = (
    <Button variant="plain" size="tiny" className="tool-more self-start" onClick={() => toggle(!all)}>
      {all ? (
        'Show fewer'
      ) : (
        <>
          {working ? <Dot tone="busy" /> : null}
          {`Show ${hidden.length} more tool ${hidden.length === 1 ? 'call' : 'calls'}`}
        </>
      )}
    </Button>
  );
  if (all)
    return (
      <>
        {parts.map(card)}
        {more}
      </>
    );
  return (
    <>
      {parts.slice(0, TOOLS_SHOWN).map(card)}
      {more}
      {rest.filter(asks).map(card)}
    </>
  );
}

/** What breaks a run of tool calls: a part that shows something (step marks and empty text don't). */
const breaksRun = (p: ChatPart): boolean =>
  p.type === 'text' ? !!p.text.trim() : p.type !== 'dynamic-tool' && p.type !== 'step-start';

function TextPart({
  text,
  variant,
  streaming,
  dim,
  onSend,
}: {
  text: string;
  variant: Variant;
  streaming: boolean;
  dim: boolean;
  onSend: (t: string) => void;
}) {
  const rich = !!text && isRichCode(text);
  const mentions = useMemo(() => (rich ? [] : findFileMentions(text)), [text, rich]);
  const cls = dim ? ' compacted' : '';
  if (!text) return null;
  return (
    <>
      {rich ? (
        <div
          className={`${variant === 'compact' ? AC_AGENT : variant === 'mini' ? ST_ASSISTANT : 'msg assistant'} rich${cls}`}
        >
          <RichGuard fallback={<pre className="hint">{text}</pre>}>
            <Suspense fallback={<pre className="hint">{text}</pre>}>
              <RichAnswer code={text} streaming={streaming} onSend={onSend} />
            </Suspense>
          </RichGuard>
        </div>
      ) : variant === 'compact' ? (
        <div className={`${AC_AGENT}${cls}`}>
          <Markdown text={text} className={AC_TEXT} />
        </div>
      ) : variant === 'mini' ? (
        <Markdown text={text.length > 4000 ? `${text.slice(0, 4000)}…` : text} className={`${ST_ASSISTANT}${cls}`} />
      ) : (
        <Markdown text={text} className={`msg assistant${streaming ? ' cursor' : ''}${cls}`} />
      )}
      {mentions.length ? <Previews paths={mentions} small={variant !== 'full'} /> : null}
    </>
  );
}

export interface MessageViewProps {
  m: ChatMessage;
  variant: Variant;
  /** a run is going in this chat */
  busy: boolean;
  /** this message is the one streaming in */
  streaming: boolean;
  /** shown dimmed (only remembered as the compacted history) */
  dim: boolean;
  /** what a Rich answer's buttons send */
  onSend: (text: string) => void;
  /** whose chat this is (an ask_user card shows that agent's question) */
  owner?: QuestionOwner | null;
}

/** Your message (or another agent's to this one), with its files. joined: sent while it worked, and taken into that turn. */
function UserBubble({
  text,
  attachments,
  from,
  variant,
  dim,
  joined = false,
  recalled,
}: {
  text: string;
  attachments: readonly string[];
  from?: string | null;
  variant: Variant;
  dim: boolean;
  joined?: boolean;
  recalled?: RecalledMemory[];
}) {
  const project = useContext(ChatProject);
  const paths = [...attachments, ...findFileMentions(text)];
  const cls = variant === 'compact' ? AC_USER : variant === 'mini' ? ST_USER : 'msg user';
  return (
    <>
      <div className={`${cls}${joined ? ' joined' : ''}${dim ? ' compacted' : ''}`}>
        {from && variant === 'full' ? <div className="from">from {from}</div> : null}
        {text ? variant === 'compact' ? <div>{text}</div> : text : null}
      </div>
      {joined ? (
        <div className="joined-note -mt-1 self-end text-[12px] leading-[normal] text-faint">Read while it worked</div>
      ) : null}
      {recalled?.length && variant === 'full' ? (
        <button
          type="button"
          className="recalled-note -mt-1 cursor-pointer self-end border-0 bg-transparent p-0 text-[12px] leading-[normal] text-faint hover:text-dim hover:underline"
          title="What it remembered for this message"
          onClick={() => openRecalled(recalled, project)}
        >
          {`Used ${recalled.length} ${recalled.length === 1 ? 'memory' : 'memories'}`}
        </button>
      ) : null}
      {paths.length ? <Previews paths={paths} small={variant !== 'full'} /> : null}
    </>
  );
}

export function MessageView({ m, variant, busy, streaming, dim, onSend, owner }: MessageViewProps) {
  if (m.role === 'user') {
    const { text, attachments } = readUser(m);
    return (
      <UserBubble
        text={text}
        attachments={attachments}
        from={m.metadata?.from}
        variant={variant}
        dim={dim}
        recalled={m.metadata?.recalled}
      />
    );
  }
  const lastText = m.parts.findLastIndex((p) => p.type === 'text');
  // each run of back-to-back tool calls, by where it starts; the calls after its first draw with it
  const runs = new Map<number, DynamicToolUIPart[]>();
  let run: DynamicToolUIPart[] | null = null;
  m.parts.forEach((p, i) => {
    if (p.type === 'dynamic-tool') {
      if (run) run.push(p);
      else runs.set(i, (run = [p]));
    } else if (breaksRun(p)) run = null;
  });
  return (
    <>
      {m.parts.map((p: ChatPart, i) => {
        const key = `${m.id}:${i}`;
        if (p.type === 'text')
          return (
            <TextPart
              key={key}
              text={p.text}
              variant={variant}
              streaming={streaming && i === lastText && p.state === 'streaming'}
              dim={dim}
              onSend={onSend}
            />
          );
        if (p.type === 'dynamic-tool') {
          const calls = runs.get(i);
          return calls ? <ToolRun key={key} parts={calls} variant={variant} busy={busy} owner={owner} /> : null;
        }
        if (p.type === 'data-compaction') {
          const it = p.data as CompactionItem;
          if (variant === 'mini')
            return (
              <div
                key={key}
                className={ST_CMP}
                title="The engine shortened its active memory. Original messages remain saved and searchable."
              >
                Compacted
              </div>
            );
          return (
            <Dom
              key={key}
              make={() => compactionMark(it, { compact: variant === 'compact' })}
              deps={[it.id, variant]}
            />
          );
        }
        if (p.type === 'data-error') {
          // a stop (yours, or to take your new message) isn't a failure: a quiet line, the work above it kept
          const e = p.data as { text: string; stopped?: string };
          const quiet = !!e.stopped || STOP_LINES.has(e.text.trim());
          return (
            <div
              key={key}
              className={
                quiet
                  ? 'st-stopped self-stretch py-2 text-center text-[13px] text-dim'
                  : variant === 'full'
                    ? 'msg error'
                    : variant === 'compact'
                      ? AC_ERR
                      : ST_ERR
              }
            >
              {e.text}
            </div>
          );
        }
        if (p.type === 'data-steer') {
          const s = p.data as { text: string; from?: string | null; attachments?: string[] };
          return (
            <UserBubble
              key={key}
              text={s.text}
              attachments={s.attachments || []}
              from={s.from}
              variant={variant}
              dim={dim}
              joined
            />
          );
        }
        if (p.type === 'data-meta') {
          if (variant !== 'full') return null;
          const text = (p.data as { text: string }).text;
          // a long report under a heading ("Delegated work finished:" and the answers): the heading, the report on request
          const split = splitReport(text);
          if (!split)
            return (
              <div key={key} className="msg meta whitespace-pre-line">
                {text}
              </div>
            );
          return (
            <ReportLine key={key} heading={split.heading} lineClass="msg meta">
              <Dom
                make={() => md(split.report)}
                deps={[split.report]}
                className="text-[13.5px] leading-[1.6] wrap-anywhere text-ink"
              />
            </ReportLine>
          );
        }
        return null;
      })}
    </>
  );
}
