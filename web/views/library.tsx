// Agent library: ready-made agents. Athena's own (library/athena-agents), Hermes profiles, Claude Code subagents and
// your presets. A React page on Base UI controls.
import { defaultModelForEngine } from '../../shared/modeldefaults.ts';
import { Plate } from '../ui/surface.tsx';
import { Bone, Skeleton } from '../ui/skeleton.tsx';
import { Button, ButtonLink, IconButton } from '../ui/button.tsx';
import { Pill } from '../ui/marks.tsx';
import { memo, useEffect, useState } from 'react';
import type { CSSProperties, ReactNode } from 'react';
import { h, attempt, navigate, md, modal, toast, refreshSoon, confirmBox } from '../core.ts';
import { rpc } from '../client/rpc.ts';
import { Chips, SearchBox, Segmented, Tabs } from '../ui/controls.tsx';
import { EmptyState } from '../emptystate.tsx';
import { domButton } from '../ui/dom.ts';
import { Icon, reactPage, useAppState } from '../ui/react.tsx';
import { ProgramGlyph } from '../ui/programmark.tsx';
import { modelInfo, openModelPicker } from '../models.tsx';
import type { ModelPatch } from '../models.tsx';
import type {
  Agent,
  AppState,
  EngineId,
  LibraryAgentListing,
  LibraryIndex,
  PresetListing,
} from '../../shared/types.ts';

type Overrides = Pick<Agent, 'engine' | 'model'> & Partial<Pick<Agent, 'provider' | 'effort'>>;
type HirePayload =
  | { source: 'library'; slug: string; overrides: Overrides }
  | { source: 'hermes'; profile: string }
  | { source: 'claude'; slug: string };
type Tab = 'athena' | 'hermes' | 'claude' | 'presets';

// Kept while you move around the app, as before.
let lastTab: Tab = 'athena';
let lastQuery = '';
let lastGroup = '';
/** The chip for the agents the Home page's "Add Athena team" hires (not a group id: those are folder names). */
const STARTER = ':starter';
const STARTER_LABEL = 'Starter team';

const params = () => new URLSearchParams(location.hash.split('?')[1] || '');
// Opened from a Station branch (#/library?branch=id): new hires join that branch.
const branchParam = () => params().get('branch');

function overrides(engine: EngineId, data: AppState, choice: ModelPatch | null): Overrides {
  const d = data.settings.defaults;
  return {
    engine,
    model:
      engine === 'eve'
        ? choice?.model || defaultModelForEngine(engine, d, choice?.provider)
        : defaultModelForEngine(engine, d),
    ...(engine === 'eve' && choice ? { provider: choice.provider, effort: choice.effort } : {}),
  };
}

async function hire(payload: HirePayload, name: string): Promise<Agent | undefined> {
  const a = await attempt(() => rpc.library.hire(payload));
  if (!a) return;
  refreshSoon(0);
  const branch = branchParam();
  if (branch) {
    const wf = await rpc.workflows.get({ id: branch }).catch(() => null);
    if (wf) {
      wf.members = [...new Set([...(wf.members || []), a.id])];
      // the step list mirrors members (the Team editor and runs use it)
      const steps = wf.steps || [];
      if (!steps.some((s) => s.type === 'agent' && s.agentId === a.id))
        wf.steps = [
          ...steps,
          {
            id: Math.random().toString(36).slice(2),
            type: 'agent',
            agentId: a.id,
            prompt: steps.length ? 'Continue from this:\n{{prev}}' : '{{input}}',
          },
        ];
      await rpc.workflows.change({ ...wf, id: branch }).catch(() => {});
      toast(`${name} joined the ${wf.name} team`);
      return a;
    }
  }
  toast(`${name} joined your team`);
  return a;
}

async function preview(a: LibraryAgentListing, doHire: () => unknown) {
  const full = await attempt(() => rpc.library.agent({ slug: a.slug }));
  if (!full) return;
  const m = modal({
    title: `${a.emoji} ${a.name}`,
    body: h('div.msg.assistant', md(full.body.replace(/^---[\s\S]*?---/, ''))),
    foot: [
      domButton({ variant: 'ghost', onclick: () => m.close() }, 'Close'),
      domButton({ onclick: () => (m.close(), doHire()) }, 'Hire'),
    ],
  });
}

// A card reads the same on Agents, here and on Skills: mark, name and a line about it; what it does; its actions.
const CARD_TITLE = 'card-title text-[15px]';
const CARD_META = 'mt-0.5 text-[12.5px] text-dim';
const CARD_TOP = 'card-top metope items-center [&_.avatar]:size-10 [&_.avatar]:text-[20px]';
const CARD_FOOT = 'card-foot border-t border-line pt-4';

/** A row that scrolls sideways (on a phone) opens with the picked choice in sight. */
function showPicked(row: HTMLDivElement | null) {
  const on = row?.querySelector('[aria-pressed="true"]');
  if (row && on) row.scrollLeft += on.getBoundingClientRect().left - row.getBoundingClientRect().left - 16;
}

// ---------- while it loads: the page's shape ----------
const LEDE =
  'Hire a specialist and it joins your team with its instructions already written. You can change anything afterwards.';
const TAB_W = ['w-24', 'w-30', 'w-44', 'w-28'];
const CHIP_W = ['w-11', 'w-25', 'w-24', 'w-17', 'w-36', 'w-44', 'w-40', 'w-36', 'w-40', 'w-44', 'w-40'];
const TITLE_W = ['w-32', 'w-28', 'w-24', 'w-36'];

function LibrarySkeleton() {
  return (
    <Skeleton label="Loading library…">
      <p className="lede max-w-[68ch]">{LEDE}</p>
      <div className="flex gap-7 border-b border-line px-4 pt-2 pb-3.5 overflow-hidden">
        {TAB_W.map((w, i) => (
          <Bone key={i} className={`h-4 ${w}`} />
        ))}
      </div>
      <div className="mt-8 flex flex-col items-start gap-4">
        <Bone className="h-10 w-[min(640px,100%)]" />
        <Bone className="h-10 w-[min(400px,100%)]" />
      </div>
      <div className="mt-3 flex flex-wrap gap-2 max-sm:h-8 max-sm:overflow-hidden">
        {CHIP_W.map((w, i) => (
          <Bone key={i} className={`h-8 rounded-ctl ${w}`} />
        ))}
      </div>
      <div className="cards mt-6">
        {Array.from({ length: 8 }, (_, i) => (
          <Plate key={i} className="card hover:shadow-none">
            <div className="card-top">
              <Bone className="size-10 rounded-ctl" />
              <div className="flex min-w-0 flex-1 flex-col gap-2 pt-1">
                <Bone className={`h-4 ${TITLE_W[i % TITLE_W.length]}`} />
                <Bone className="h-3 w-16" />
              </div>
            </div>
            <div className="flex flex-col gap-2 py-1">
              <Bone className="h-3 w-full" />
              <Bone className="h-3 w-3/5" />
            </div>
            <div className={CARD_FOOT}>
              <Bone className="h-7 w-14" />
              <Bone className="h-7 w-15" />
            </div>
          </Plate>
        ))}
      </div>
    </Skeleton>
  );
}

// ---------- the page ----------
function LibraryPage() {
  const data = useAppState();
  const [lib, setLib] = useState<LibraryIndex | null>(null);
  const [presets, setPresets] = useState<PresetListing[]>([]);
  const [failed, setFailed] = useState<string | null>(null);
  const [tab, setTab] = useState<Tab>(() => (params().get('tab') === 'presets' ? 'presets' : lastTab));
  const [engine, setEngine] = useState<EngineId>(() => data?.settings?.defaults?.engine || 'claude-code');
  const [apiChoice, setApiChoice] = useState<ModelPatch | null>(null);

  useEffect(() => {
    let live = true;
    Promise.all([rpc.library.list(), rpc.presets.list().catch((): PresetListing[] => [])])
      .then(([l, p]) => live && (setLib(l), setPresets(p)))
      .catch((e: unknown) => live && setFailed(e instanceof Error ? e.message : String(e)));
    return () => void (live = false);
  }, []);

  if (failed)
    return (
      <Plate className="panel">
        <p className="text-red">Something went wrong: {failed}</p>
      </Plate>
    );
  if (!lib || !data) return <LibrarySkeleton />;

  const pick = (t: Tab) => setTab((lastTab = t));
  const tabs = [
    { value: 'athena' as const, label: `Athena (${lib.agents.length})` },
    { value: 'hermes' as const, label: `Hermes profiles (${lib.hermes.length})` },
    { value: 'claude' as const, label: `Claude Code subagents (${lib.claude.length})` },
    { value: 'presets' as const, label: `Your presets (${presets.length})` },
  ];
  const runsOn =
    tab === 'athena' ? (
      <div className="mb-4 flex flex-wrap items-center gap-x-3 gap-y-2">
        <span className="label">Runs on</span>
        {/* (on a phone the programs scroll sideways in one line, as the tabs do) */}
        <div
          ref={showPicked}
          className="max-w-full min-w-0 max-sm:w-full max-sm:overflow-x-auto max-sm:[&_.seg]:w-max max-sm:[&_.seg]:max-w-none max-sm:[&_.seg]:flex-nowrap"
        >
          <Segmented
            label="Runs on"
            options={data.engineList.map((e) => ({
              value: e.id,
              label: (
                <span className="inline-flex items-center gap-2">
                  <ProgramGlyph id={e.id} size={14} />
                  {e.label}
                </span>
              ),
            }))}
            value={engine}
            onChange={setEngine}
          />
        </div>
        {engine === 'eve' ? (
          <Button
            variant="ghost"
            size="small"
            onClick={(event) =>
              openModelPicker(
                event.currentTarget,
                apiChoice || { engine: 'eve', provider: 'openrouter', model: data.settings.defaults.openrouterModel },
                setApiChoice,
                { title: 'Model for new hires', engines: ['eve'] },
              )
            }
          >
            {apiChoice ? `${modelInfo(apiChoice).where} · ${modelInfo(apiChoice).short}` : 'Choose Eve model'}
          </Button>
        ) : null}
      </div>
    ) : null;
  const ov = () => overrides(engine, data, apiChoice);

  return (
    <>
      <p className="lede max-w-[68ch]">{LEDE}</p>
      {branchParam() ? (
        <Plate className="panel mb-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <span>Hiring into a Station team: new hires are added as its next step.</span>
            <ButtonLink variant="ghost" size="small" href="#/station">
              Back to Station
            </ButtonLink>
          </div>
        </Plate>
      ) : null}
      <Tabs label="Agent library" tabs={tabs} value={tab} onChange={pick} rowClassName="[&_.tabs]:flex-1">
        {tab === 'athena' ? <Athena lib={lib} overrides={ov} runsOn={runsOn} /> : null}
        {tab === 'hermes' ? <Hermes lib={lib} data={data} /> : null}
        {tab === 'claude' ? <Claude lib={lib} /> : null}
        {tab === 'presets' ? <Presets presets={presets} reload={() => rpc.presets.list().then(setPresets)} /> : null}
      </Tabs>
    </>
  );
}

/** A card's buttons: one to add it, then Chat and Edit for the agent it made. */
function HireFoot({
  onHire,
  children,
}: {
  onHire: () => Promise<Agent | undefined>;
  children: (hire: () => void) => ReactNode;
}) {
  const [hired, setHired] = useState<Agent | null>(null);
  const [busy, setBusy] = useState(false);
  const go = async () => {
    if (busy) return;
    setBusy(true);
    const a = await onHire();
    setBusy(false);
    if (a) setHired(a);
  };
  return (
    <div className={CARD_FOOT}>
      {hired ? (
        <>
          <Button variant="ghost" size="small" onClick={() => navigate(`#/agents/${hired.id}`)}>
            Chat
          </Button>
          <Button variant="plain" size="small" onClick={() => navigate(`#/agents/${hired.id}/edit`)}>
            Edit
          </Button>
        </>
      ) : (
        children(go)
      )}
    </div>
  );
}

function Card({ top, sub, foot }: { top: ReactNode; sub?: ReactNode; foot: ReactNode }) {
  return (
    <Plate className="card hover:shadow-none">
      <div className={CARD_TOP}>{top}</div>
      {sub}
      {foot}
    </Plate>
  );
}

// ---------- the shelves ----------
/** A rolled scroll from its end, 12px across: the turns of the roll, wound around a knob. */
const ROLL = 'M4.7 0A4.45 4.45 0 0 1 -4.2 0A3.95 3.95 0 0 1 3.7 0A3.3 3.3 0 0 1 -2.9 0A2.6 2.6 0 0 1 2.3 0';
const ROLL_D = 12;
/** Six to a pile: three, two on them, one on top. */
const PILE = [3, 2, 1].flatMap((count, row) =>
  Array.from({ length: count }, (_, i) => [ROLL_D / 2 + (row * ROLL_D) / 2 + i * ROLL_D, ROLL_D * (0.5 + row * 0.866)]),
);
const PILE_H = ROLL_D * (1 + 2 * 0.866);

/** What lies on a division's shelf: a scroll for each of its agents, its knob in the agent's colour. */
const Scrolls = memo(function Scrolls({ colors }: { colors: readonly (string | undefined)[] }) {
  const piles = Math.ceil(colors.length / 6);
  const gap = ROLL_D * 3 + 7;
  const last = colors.length % 6 || 6;
  const width = (piles - 1) * gap + Math.min(last, 3) * ROLL_D;
  const height = PILE_H + 1;
  return (
    <svg
      aria-hidden="true"
      className="pointer-events-none block flex-none max-sm:hidden"
      width={width + 1}
      height={height}
      viewBox={`-0.5 0 ${width + 1} ${height}`}
    >
      {colors.map((c, i) => {
        const [x, up] = PILE[i % 6]!;
        return (
          <g key={i} transform={`translate(${(Math.floor(i / 6) * gap + x!).toFixed(1)} ${(height - up!).toFixed(1)})`}>
            <circle r={ROLL_D / 2 - 0.4} fill="var(--stone)" stroke="var(--stone-edge)" strokeWidth=".9" />
            <path d={ROLL} fill="none" stroke="var(--stone-edge)" strokeWidth=".7" />
            <circle r="1.5" style={{ fill: c || 'var(--color-gilt)' }} />
          </g>
        );
      })}
    </svg>
  );
});

/** A division of the library: its name carved over a shelf with its agents' scrolls. Their cards follow in the grid. */
function Shelf({ label, agents }: { label: string; agents: LibraryAgentListing[] }) {
  return (
    <div className="col-span-full flex flex-col not-first:mt-7">
      <div className="flex min-h-9 items-end justify-between gap-6 pr-1">
        <h2 className="section m-0 pb-2.5">
          {label}
          <span className="label tabular-nums">{agents.length}</span>
        </h2>
        <Scrolls colors={agents.map((a) => a.color)} />
      </div>
      <span aria-hidden="true" className="shelf-board" />
      <span aria-hidden="true" className="dentils" />
    </div>
  );
}

/** The library as it stands: every division in turn, or the one that is picked. What a search finds is one list. */
function shelvesOf(list: LibraryAgentListing[], group: string): { label: string; agents: LibraryAgentListing[] }[] {
  if (group === STARTER) return list.length ? [{ label: STARTER_LABEL, agents: list }] : [];
  const by = new Map<string, { label: string; agents: LibraryAgentListing[] }>();
  for (const a of list) {
    const shelf = by.get(a.group) ?? { label: a.groupLabel, agents: [] };
    shelf.agents.push(a);
    by.set(a.group, shelf);
  }
  return [...by.values()];
}

function Athena({ lib, overrides: ov, runsOn }: { lib: LibraryIndex; overrides: () => Overrides; runsOn: ReactNode }) {
  const [query, setQuery] = useState(lastQuery);
  const [group, setGroup] = useState(lastGroup);
  const groups = [...new Map(lib.agents.map((a) => [a.group, a.groupLabel])).entries()];
  const q = query.toLowerCase();
  const inGroup = (a: LibraryAgentListing) => !group || (group === STARTER ? a.starter : a.group === group);
  const list = lib.agents.filter(
    (a) => inGroup(a) && (!q || `${a.name} ${a.specialty} ${a.description} ${a.groupLabel}`.toLowerCase().includes(q)),
  );
  const card = (a: LibraryAgentListing) => {
    const doHire = () => hire({ source: 'library', slug: a.slug, overrides: ov() }, a.name);
    return (
      <Card
        key={a.slug}
        top={
          <>
            <div className="avatar" style={{ '--agent-color': a.color || 'var(--color-accent)' } as CSSProperties}>
              {a.emoji}
            </div>
            <div className="flex-1 min-w-0">
              <div className={CARD_TITLE}>{a.name}</div>
              <div className={CARD_META}>{a.groupLabel}</div>
            </div>
          </>
        }
        sub={<div className="card-sub text-[13px]">{a.description}</div>}
        foot={
          <HireFoot onHire={doHire}>
            {(go) => (
              <>
                <Button variant="ghost" size="small" onClick={go}>
                  Hire
                </Button>
                <Button variant="plain" size="small" onClick={() => void preview(a, go)}>
                  Read
                </Button>
              </>
            )}
          </HireFoot>
        }
      />
    );
  };
  return (
    <>
      {runsOn}
      <div>
        <SearchBox
          className="w-[min(400px,100%)]"
          autoFocus
          label="Search the agents"
          placeholder={`Search ${lib.agents.length} agents: "seo", "unity", "contracts", "security"…`}
          value={query}
          onChange={(v) => setQuery((lastQuery = v))}
        />
      </div>
      {/* (a toggle's value can't be empty, so All is 'all') */}
      {/* (on a phone: one line that scrolls sideways, to the edges of the screen) */}
      <div ref={showPicked} className="mt-3 max-sm:-mx-4 max-sm:overflow-x-auto max-sm:px-4 max-sm:py-1">
        <Chips
          label="Group"
          className="max-sm:w-max max-sm:flex-nowrap"
          options={[
            { value: 'all', label: 'All' },
            { value: STARTER, label: STARTER_LABEL },
            ...groups.map(([value, label]) => ({ value, label })),
          ]}
          value={group || 'all'}
          onChange={(g) => setGroup((lastGroup = g === 'all' ? '' : g))}
        />
      </div>
      {/* (one grid whatever is shown, so a card that was hired from keeps its Chat and Edit) */}
      <div className="cards mt-7">
        {q
          ? list.map(card)
          : shelvesOf(list, group).flatMap((s) => [
              <Shelf key={`shelf:${s.label}`} label={s.label} agents={s.agents} />,
              ...s.agents.map(card),
            ])}
        {!list.length ? (
          <div className="col-span-full">
            <EmptyState icon="search" title="No agent matches." />
          </div>
        ) : null}
      </div>
    </>
  );
}

function Hermes({ lib, data }: { lib: LibraryIndex; data: AppState }) {
  if (!lib.hermes.length)
    return (
      <EmptyState
        icon="bot"
        title={data.engines.hermes.installed ? 'No Hermes profiles found.' : 'Hermes is not installed on this PC.'}
      />
    );
  const have = new Set(data.agents.filter((a) => a.engine === 'hermes').map((a) => a.hermesProfile || 'default'));
  return (
    <>
      <p className="hint mb-6 max-w-[68ch]">
        Each Hermes profile keeps its own memory, skills and tools. Add one to chat with it here, use it in workflows,
        or let other agents ask it for help.
      </p>
      <div className="cards">
        {lib.hermes.map((p) => (
          <Card
            key={p.name}
            top={
              <>
                <div className="avatar">☤</div>
                <div className="flex-1 min-w-0">
                  <div className={CARD_TITLE}>{p.name}</div>
                  <div
                    className={CARD_META}
                  >{`${p.model} · gateway ${p.gateway}${p.isDefault ? ' · default' : ''}`}</div>
                </div>
              </>
            }
            foot={
              have.has(p.name) ? (
                <div className={CARD_FOOT}>
                  <Pill tone="ok">on your team</Pill>
                </div>
              ) : (
                <HireFoot onHire={() => hire({ source: 'hermes', profile: p.name }, p.name)}>
                  {(go) => (
                    <Button variant="ghost" size="small" onClick={go}>
                      Add as agent
                    </Button>
                  )}
                </HireFoot>
              )
            }
          />
        ))}
      </div>
    </>
  );
}

function Claude({ lib }: { lib: LibraryIndex }) {
  return (
    <>
      <p className="hint mb-6 max-w-[68ch]">
        Subagents saved in ~/.claude/agents. Import one as a dashboard agent, or go the other way with "Install in
        Claude Code" on any agent.
      </p>
      {lib.claude.length ? (
        <div className="cards">
          {lib.claude.map((s) => (
            <Card
              key={s.slug}
              top={
                <>
                  <div className="avatar">✳️</div>
                  <div className="flex-1 min-w-0">
                    <div className={CARD_TITLE}>{s.name}</div>
                  </div>
                </>
              }
              sub={<div className="card-sub text-[13px]">{s.description}</div>}
              foot={
                <HireFoot onHire={() => hire({ source: 'claude', slug: s.slug }, s.name)}>
                  {(go) => (
                    <Button variant="ghost" size="small" onClick={go}>
                      Import
                    </Button>
                  )}
                </HireFoot>
              }
            />
          ))}
        </div>
      ) : (
        <EmptyState icon="terminal" title="No Claude Code subagents found." />
      )}
    </>
  );
}

// Agents and teams you saved as presets: make a fresh copy in this project.
function Presets({ presets, reload }: { presets: PresetListing[]; reload: () => Promise<unknown> }) {
  const [busy, setBusy] = useState<string | null>(null);
  const use = async (p: PresetListing) => {
    setBusy(p.id);
    const r = await attempt(
      () => rpc.presets.use({ id: p.id }),
      p.kind === 'team' ? `Team "${p.name}" created with ${p.members!.length} agents` : `${p.name} created`,
    );
    setBusy(null);
    if (!r) return;
    refreshSoon(0);
    if ('agent' in r) navigate(`#/agents/${r.agent.id}/edit`);
    else navigate(`#/station?team=${r.team.id}`);
  };
  const del = async (p: PresetListing) => {
    if (
      !(await confirmBox(`Delete the preset "${p.name}"? Agents and teams made from it stay.`, {
        ok: 'Delete',
        danger: true,
      }))
    )
      return;
    if (await attempt(() => rpc.presets.remove({ id: p.id }), 'Deleted')) await reload();
  };
  const card = (p: PresetListing) => (
    <Card
      key={p.id}
      top={
        <>
          {p.kind === 'team' ? (
            <div
              className="avatar"
              style={
                {
                  '--agent-color': p.color || 'var(--color-accent)',
                  color: p.color || 'var(--color-accent)',
                } as CSSProperties
              }
            >
              <Icon name="users" size={18} />
            </div>
          ) : (
            <div className="avatar">{p.emoji || '🤖'}</div>
          )}
          <div className="flex-1 min-w-0">
            <div className={CARD_TITLE}>{p.name}</div>
            <div className={CARD_META}>
              {p.kind === 'team' ? `Team · ${p.members!.length} agents${p.lead ? ` · ★ ${p.lead}` : ''}` : 'Agent'}
            </div>
          </div>
        </>
      }
      sub={
        <>
          {p.description ? <div className="card-sub text-[13px]">{p.description}</div> : null}
          {p.kind === 'team' ? (
            <div className="my-1 flex flex-wrap gap-2">
              {p.members!.map((m) => (
                <Pill key={m.name}>{`${m.emoji || ''} ${m.name}`}</Pill>
              ))}
            </div>
          ) : null}
          {p.skills?.length ? (
            <div className="hint">{`${p.skills.length} skill${p.skills.length === 1 ? '' : 's'}`}</div>
          ) : null}
        </>
      }
      foot={
        <div className={CARD_FOOT}>
          <Button variant="ghost" size="small" disabled={busy === p.id} onClick={() => void use(p)}>
            <Icon name="plus" size={13} />
            {p.kind === 'team' ? 'Create this team' : 'Create this agent'}
          </Button>
          <IconButton
            variant="quiet"
            className="ml-auto"
            type="button"
            title="Delete preset"
            aria-label={`Delete the preset ${p.name}`}
            onClick={() => void del(p)}
          >
            <Icon name="trash-2" size={14} />
          </IconButton>
        </div>
      }
    />
  );
  const teamsP = presets.filter((p) => p.kind === 'team');
  const agentsP = presets.filter((p) => p.kind === 'agent');
  return (
    <>
      <p className="hint mb-6 max-w-[68ch]">
        Save any agent or team as a preset (its panel on the Station, or right-click it). Presets work in every project:
        each use makes fresh copies here.
      </p>
      {!presets.length ? <EmptyState icon="bookmark-plus" title="No presets yet." /> : null}
      {teamsP.length ? (
        <>
          <h2 className="section mt-2">{`Teams (${teamsP.length})`}</h2>
          <div className="cards">{teamsP.map(card)}</div>
        </>
      ) : null}
      {agentsP.length ? (
        <>
          <h2 className="section mt-10">{`Agents (${agentsP.length})`}</h2>
          <div className="cards">{agentsP.map(card)}</div>
        </>
      ) : null}
    </>
  );
}

/** Forgets the remembered tab, search and group (tests). */
export function resetLibrary(): void {
  lastTab = 'athena';
  lastQuery = '';
  lastGroup = '';
}

// ---------- the router's view ----------
export const title = () => 'Agent library';
export const { render, unmount } = reactPage(() => <LibraryPage />);
