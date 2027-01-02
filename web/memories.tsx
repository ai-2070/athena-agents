// Vector memory on the page: the project's switch and status (Settings › General), and the Memories of an agent, a
// team or the Brain: search them, add one, change, forget and restore. The list follows live changes (the
// "memories" event). The Memories of a project that isn't open are read and changed there (Overview panes).
import { useCallback, useEffect, useReducer, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { attempt, ago, confirmBox, onEvent, state } from './core.ts';
import { projectAt } from './client/connection.ts';
import { rpc, rpcAt } from './client/rpc.ts';
import { Button } from './ui/button.tsx';
import { Pill } from './ui/marks.tsx';
import { Row, SearchBox, Section, Segmented, SwitchRow } from './ui/controls.tsx';
import { Icon } from './ui/react.tsx';
import { openModal } from './ui/overlays.tsx';
import { SelectControl } from './ui/select.tsx';
import { domButton } from './ui/dom.ts';
import { icon } from './icons.ts';
import { composing } from './keys.ts';
import { useDialogDraft } from './unsaved.ts';
import { MEMORY_CATEGORIES, MEMORY_TEXT_MAX } from '../shared/memories.ts';
import type {
  MemoryCategory,
  MemoryListing,
  MemoryRecord,
  RecalledMemory,
  VectorMemoryStatus,
} from '../shared/types.ts';

const PAGE = 50;
type Show = 'live' | 'replaced' | 'removed';

const CATEGORY_LABEL: Record<MemoryCategory, string> = {
  preference: 'Preference',
  fact: 'Fact',
  decision: 'Decision',
  procedure: 'How to',
  person: 'Person',
  other: 'Other',
};
const BY: Record<MemoryRecord['by'], string> = {
  user: 'You',
  agent: 'It saved this',
  auto: 'From a chat',
  brain: 'The Brain',
};

const day = (ts: number) => new Date(ts).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });

/** The Memories of one owner: an agent's id, "team:<id>" or "brain". */
export function MemoriesPanel({ owner, projectId }: { owner: string; projectId?: string }): ReactNode {
  const at = projectAt(projectId);
  const project = projectId || state.data?.project?.id || null;
  const [query, setQuery] = useState('');
  const [show, setShow] = useState<Show>('live');
  const [limit, setLimit] = useState(PAGE);
  const [list, setList] = useState<MemoryListing | null>(null);
  const [failed, setFailed] = useState(false);
  const [editing, setEditing] = useState<string | null>(null);
  const [draft, setDraft] = useState('');
  const [adding, setAdding] = useState('');
  const [category, setCategory] = useState<MemoryCategory>('fact');
  const latest = useRef(0);

  const load = useCallback(async () => {
    const n = ++latest.current;
    const r = await rpcAt(at)
      .memories.list({ owner, query, show, limit })
      .catch(() => null);
    if (n !== latest.current) return;
    setFailed(!r);
    if (r) setList(r);
  }, [owner, query, show, limit, at]);

  useEffect(() => void load(), [load]);
  // live: an agent, a chat or another tab changed them
  useEffect(
    () =>
      onEvent((ev) => {
        if (ev.type === 'memories' && ev.owner === owner && (!ev.project || ev.project === project)) void load();
      }),
    [load, owner, project],
  );

  const add = async () => {
    const text = adding.trim();
    if (!text) return;
    if (await attempt(() => rpcAt(at).memories.add({ owner, text, category }), 'Remembered')) setAdding('');
  };
  const saveEdit = async (r: MemoryRecord) => {
    const text = draft.trim();
    if (text && text !== r.text && !(await attempt(() => rpcAt(at).memories.edit({ owner, id: r.id, text }), 'Saved')))
      return;
    setEditing(null);
  };
  const clear = async () => {
    if (
      !(await confirmBox(`Forget all ${list?.live ?? ''} memories? Each can still be restored for 30 days.`, {
        ok: 'Forget all',
        danger: true,
      }))
    )
      return;
    await attempt(
      () => rpcAt(at).memories.clear({ owner }),
      (r) => `Forgot ${r.count} memories`,
    );
  };

  const records = list?.records ?? [];
  const edited = records.find((r) => r.id === editing);
  useDialogDraft(() => !!adding.trim() || (!!edited && draft !== edited.text));
  return (
    <div className="memories flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <SearchBox
          className="min-w-48 flex-1"
          value={query}
          onChange={(v) => (setQuery(v), setLimit(PAGE))}
          placeholder="Search memories"
          label="Search memories"
        />
        <Segmented
          label="Show"
          value={show}
          onChange={(v) => (setShow(v), setLimit(PAGE))}
          options={[
            { value: 'live', label: 'Remembered' },
            { value: 'replaced', label: 'Replaced' },
            { value: 'removed', label: 'Forgotten' },
          ]}
        />
      </div>
      {show === 'live' ? (
        <div className="flex flex-wrap items-start gap-2">
          <textarea
            // (two lines on a phone, so the whole example shows)
            className="min-h-9 min-w-48 flex-1 resize-y text-[13.5px] leading-normal max-sm:min-h-15"
            rows={1}
            maxLength={MEMORY_TEXT_MAX}
            placeholder="Add a fact to remember, e.g. “The client is called Northwind.”"
            aria-label="A new memory"
            value={adding}
            onChange={(e) => setAdding(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey && !composing(e)) {
                e.preventDefault();
                void add();
              }
            }}
          />
          <div className="w-36 flex-none">
            <SelectControl
              aria-label="Kind"
              value={category}
              onChange={(v) => setCategory(v as MemoryCategory)}
              options={MEMORY_CATEGORIES.map((c) => ({ value: c, label: CATEGORY_LABEL[c] }))}
            />
          </div>
          <Button type="button" disabled={!adding.trim()} onClick={() => void add()}>
            <Icon name="plus" size={13} /> Add
          </Button>
        </div>
      ) : null}
      {failed ? (
        <p className="hint m-0">Couldn’t load the memories.</p>
      ) : !list ? (
        <p className="hint m-0">Loading…</p>
      ) : !records.length ? (
        <p className="hint m-0 memories-empty">
          {query
            ? 'No memory matches.'
            : show === 'live'
              ? 'Nothing remembered yet. With vector memory on, facts from its chats are kept here, and you can add your own.'
              : show === 'replaced'
                ? 'No memory has been replaced by a newer one.'
                : 'Nothing forgotten in the last 30 days.'}
        </p>
      ) : (
        <ul className="m-0 flex list-none flex-col divide-y divide-line rounded-box border border-line p-0">
          {records.map((r) => (
            <li key={r.id} className="memory-item flex items-start gap-3 px-3.5 py-2.5">
              <div className="min-w-0 flex-1">
                {editing === r.id ? (
                  <textarea
                    className="w-full resize-y text-[13.5px] leading-normal"
                    rows={2}
                    maxLength={MEMORY_TEXT_MAX}
                    aria-label="The memory"
                    autoFocus
                    value={draft}
                    onChange={(e) => setDraft(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && !e.shiftKey && !composing(e)) {
                        e.preventDefault();
                        void saveEdit(r);
                      } else if (e.key === 'Escape' && !composing(e)) {
                        // (only the edit: the window it is in stays open)
                        e.preventDefault();
                        e.stopPropagation();
                        setEditing(null);
                      }
                    }}
                  />
                ) : (
                  <p className="m-0 text-[13.5px] leading-normal text-ink">{r.text}</p>
                )}
                <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-[12px] text-dim">
                  <Pill>{CATEGORY_LABEL[r.category]}</Pill>
                  <span>{BY[r.by]}</span>
                  <span title={new Date(r.createdAt).toLocaleString()}>{`Remembered ${day(r.createdAt)}`}</span>
                  {r.recalls ? <span>{`used ${r.recalls} ${r.recalls === 1 ? 'time' : 'times'}`}</span> : null}
                  {r.removedAt ? <span>{`forgotten ${ago(r.removedAt)}`}</span> : null}
                </div>
              </div>
              <div className="flex flex-none items-center gap-1">
                {editing === r.id ? (
                  <>
                    <Button variant="ghost" size="tiny" type="button" onClick={() => setEditing(null)}>
                      Cancel
                    </Button>
                    <Button size="tiny" type="button" onClick={() => void saveEdit(r)}>
                      Save
                    </Button>
                  </>
                ) : show === 'live' ? (
                  <>
                    <Button
                      variant="ghost"
                      size="tiny"
                      type="button"
                      title="Change it"
                      onClick={() => (setEditing(r.id), setDraft(r.text))}
                    >
                      <Icon name="pencil" size={12} /> Edit
                    </Button>
                    {owner.startsWith('team:') ? null : (
                      <Button
                        variant="ghost"
                        size="tiny"
                        type="button"
                        title="Put it in MEMORY.md, which every chat reads, and forget it here"
                        onClick={() =>
                          void attempt(() => rpcAt(at).memories.toMemoryMd({ owner, id: r.id }), 'Moved to MEMORY.md')
                        }
                      >
                        <Icon name="file-text" size={12} /> To MEMORY.md
                      </Button>
                    )}
                    <Button
                      variant="ghost"
                      size="tiny"
                      type="button"
                      title="Forget it (it can be restored for 30 days)"
                      onClick={() => void attempt(() => rpcAt(at).memories.forget({ owner, id: r.id }), 'Forgotten')}
                    >
                      <Icon name="trash-2" size={12} /> Forget
                    </Button>
                  </>
                ) : (
                  <Button
                    variant="ghost"
                    size="tiny"
                    type="button"
                    title="Remember it again"
                    onClick={() => void attempt(() => rpcAt(at).memories.restore({ owner, id: r.id }), 'Restored')}
                  >
                    <Icon name="rotate-ccw" size={12} /> Restore
                  </Button>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
      {list ? (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="hint memories-count">
            {`${list.live} ${list.live === 1 ? 'memory' : 'memories'}`}
            {query || show !== 'live' ? ` · ${list.total} shown here` : ''}
          </span>
          <span className="flex items-center gap-1.5">
            {list.total > records.length ? (
              <Button variant="ghost" size="small" type="button" onClick={() => setLimit((n) => n + PAGE)}>
                Show more
              </Button>
            ) : null}
            {show === 'live' && list.live ? (
              <Button variant="ghost" size="small" type="button" onClick={() => void clear()}>
                Forget all
              </Button>
            ) : null}
          </span>
        </div>
      ) : null}
    </div>
  );
}

/** A window with the Memories of an agent, a team or the Brain. */
export function openMemories(owner: string, name: string, { projectId }: { projectId?: string } = {}): void {
  const m = openModal(
    <span className="flex items-center gap-2">
      <Icon name="brain" size={16} />
      {` ${name} · Memories`}
    </span>,
    () => (
      <>
        <div className="modal-body">
          <MemoriesPanel owner={owner} projectId={projectId} />
        </div>
        <div className="modal-foot">
          <Button variant="ghost" onClick={() => m.leave()}>
            Close
          </Button>
        </div>
      </>
    ),
  );
  m.el.classList.add('[&_.modal]:w-[min(760px,100%)]');
}

/** The memories recalled for a chat message ("Used 3 memories"), with whose they are. */
export function openRecalled(recalled: RecalledMemory[], projectId?: string): void {
  openModal(
    <span className="flex items-center gap-2">
      <Icon name="brain" size={16} /> Remembered for this message
    </span>,
    (shut) => (
      <>
        <div className="modal-body">
          <RecalledList recalled={recalled} projectId={projectId} />
        </div>
        <div className="modal-foot">
          <Button variant="ghost" onClick={shut}>
            Close
          </Button>
        </div>
      </>
    ),
  );
}

function RecalledList({ recalled, projectId }: { recalled: RecalledMemory[]; projectId?: string }): ReactNode {
  const [rows, setRows] = useState<(MemoryRecord | null)[] | null>(null);
  useEffect(() => {
    const at = projectAt(projectId);
    void Promise.all(
      recalled.map((m) =>
        rpcAt(at)
          .memories.get(m)
          .catch(() => null),
      ),
    ).then(setRows);
  }, [recalled, projectId]);
  if (!rows) return <p className="hint m-0">Loading…</p>;
  return (
    <ul className="recalled-list m-0 flex list-none flex-col gap-2 p-0">
      {rows.map((r, i) => (
        <li key={recalled[i].id} className="flex flex-col gap-1 rounded-box border border-line px-3.5 py-2.5">
          {r ? (
            <>
              <span className="text-[13.5px] leading-normal text-ink">{r.text}</span>
              <span className="flex flex-wrap items-center gap-2 text-[12px] text-dim">
                <Pill>{CATEGORY_LABEL[r.category]}</Pill>
                {r.removedAt ? 'Forgotten since' : r.supersededBy ? 'Replaced since' : `Remembered ${day(r.createdAt)}`}
                <Button
                  variant="ghost"
                  size="tiny"
                  type="button"
                  onClick={() =>
                    openMemories(
                      r.owner,
                      r.owner === 'brain' ? 'The Brain' : r.owner.startsWith('team:') ? 'The team' : 'The agent',
                      { projectId },
                    )
                  }
                >
                  All its memories
                </Button>
              </span>
            </>
          ) : (
            <span className="text-[13px] text-dim">This memory isn’t there any more.</span>
          )}
        </li>
      ))}
    </ul>
  );
}

/** A button that opens them. */
export function memoriesButton(
  owner: string,
  name: string,
  { projectId }: { projectId?: string } = {},
): HTMLButtonElement {
  return domButton(
    {
      variant: 'ghost',
      size: 'small',
      type: 'button',
      title: 'The facts it keeps in vector memory: search, add, change and forget',
      onclick: () => openMemories(owner, name, { projectId }),
    },
    icon('brain', 13),
    'Memories',
  );
}

// ---------- Settings › General ----------
function statusLine(s: VectorMemoryStatus): string {
  const parts: string[] = [];
  if (s.embedder.ready) parts.push(`Searches by meaning and by words (${s.embedder.model})`);
  else if (s.embedder.reason) parts.push(`Searches by words only: ${s.embedder.reason}`);
  else parts.push(`Searches by meaning and by words (${s.embedder.model}, loads when first needed)`);
  if (s.index.rebuilding) parts.push(`making vectors: ${s.index.rebuilding.done} of ${s.index.rebuilding.total}`);
  if (s.index.reason) parts.push(s.index.reason);
  return parts.join(' · ');
}

/** The project's vector memory: the switch, what it uses, whose memories there are, and Rebuild. */
export function VectorMemorySection(): ReactNode {
  const [s, setS] = useState<VectorMemoryStatus | null>(null);
  const [, force] = useReducer((n: number) => n + 1, 0);
  // (an answer that isn't a status is ignored: this section must never take Settings down with it)
  const load = useCallback(
    () =>
      rpc.vectorMemory.status().then(
        (r) => setS(r && typeof r === 'object' && Array.isArray(r.owners) ? r : null),
        () => {},
      ),
    [],
  );
  useEffect(() => void load(), [load]);
  // the project changed, or memories came and went
  useEffect(
    () =>
      onEvent((ev) => {
        if (ev.type === 'project' || ev.type === 'projects' || ev.type === 'memories') void load();
      }),
    [load],
  );
  // while vectors are being made, the count moves
  useEffect(() => {
    if (!s?.index.rebuilding) return;
    const t = setTimeout(() => void load(), 2000);
    return () => clearTimeout(t);
  }, [s, load]);
  const name = state.data?.project?.name || 'this project';
  return (
    <Section
      title={
        <span className="inline-flex items-center gap-3">
          <span aria-hidden="true" className="grid size-8 shrink-0 place-items-center rounded-ctl bg-panel-2 text-ink">
            <Icon name="brain" size={17} />
          </span>
          <span>Vector memory</span>
        </span>
      }
      description={`In ${name}: agents, teams and the Brain keep the small facts they learn and recall the ones that fit each message. MEMORY.md stays for the few notes every chat needs.`}
    >
      <SwitchRow
        checked={!!s?.on}
        disabled={!s}
        onChange={async (on) => {
          const r = await attempt(
            () => rpc.vectorMemory.setOn({ on }),
            on ? 'Vector memory is on' : 'Vector memory is off',
          );
          if (r) setS(r);
          else force();
        }}
        title={s?.on ? 'On in this project' : 'Off in this project'}
        description={
          s?.on
            ? 'Each agent can be set to Off on its page. Agents remember the same things in Telegram, Slack and Discord as here. Nothing leaves this computer.'
            : 'Off: nothing is recalled or kept, and nothing is loaded. Memories already kept stay, and come back when you turn it on.'
        }
      />
      {s?.on ? (
        <Row title="Search" description={statusLine(s)}>
          <Button
            variant="ghost"
            size="small"
            type="button"
            title="Make the search index again from the memories"
            onClick={async () => {
              const r = await attempt(() => rpc.vectorMemory.rebuild(), 'Rebuilt the search index');
              if (r) setS(r);
            }}
          >
            <Icon name="rotate-ccw" size={13} /> Rebuild
          </Button>
        </Row>
      ) : null}
      {s?.owners.length ? (
        <Row
          title="Remembered"
          description={s.owners.map((o) => `${o.name}: ${o.live}`).join(' · ')}
          className="vector-memory-owners"
        >
          <span className="flex flex-wrap gap-1.5">
            {s.owners.slice(0, 6).map((o) => (
              <Button
                key={o.owner}
                variant="ghost"
                size="small"
                type="button"
                onClick={() => openMemories(o.owner, o.name)}
              >
                {o.name}
              </Button>
            ))}
          </span>
        </Row>
      ) : null}
    </Section>
  );
}
