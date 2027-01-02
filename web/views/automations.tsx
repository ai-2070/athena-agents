// Automations: when this happens, check that, then do this. The list, and one automation drawn as a picture with its
// steps, runs and settings beside it.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { AddStep, StepList } from '../automations/outline.tsx';
import { AutomationCanvas } from '../automations/canvas.tsx';
import { runLook } from '../automations/look.ts';
import { useAutomationProject } from '../automations/project.ts';
import type { AutomationProject } from '../automations/project.ts';
import { RunList, RunSteps, useRun, useRuns } from '../automations/runs.tsx';
import { StartPanel } from '../automations/start.tsx';
import type { StartWith } from '../automations/start.tsx';
import { TestResult } from '../automations/test.tsx';
import { NumberField } from '../automations/fields.tsx';
import { StepForm } from '../automations/stepform.tsx';
import { rpc } from '../client/rpc.ts';
import { changedFields, rebase } from '../draft.ts';
import { useUnsaved } from '../unsaved.ts';
import { Webhooks } from './webhook-list.tsx';
import { ago, attempt, confirmBox, navigate, toast } from '../core.ts';
import { EmptyState } from '../emptystate.tsx';
import { deletedButton, openHistory } from '../history.tsx';
import { Button, ButtonLink } from '../ui/button.tsx';
import { Field, Switch, Tabs } from '../ui/controls.tsx';
import { Pill } from '../ui/marks.tsx';
import { DomNode, Icon, ProjectScoped, reactPage, useReconnect, useServerEvents } from '../ui/react.tsx';
import { Plate } from '../ui/surface.tsx';
import { STEP_ICON, graphSummary, stepTitle } from '../../shared/automations/describe.ts';
import { addStep, removeStep, starterGraph, stepsFrom, triggerOf } from '../../shared/automations/graph.ts';
import type { AddableKind } from '../../shared/automations/graph.ts';
import type { AutomationTest } from '../../shared/automations/replay.ts';
import type { LayoutSlot } from '../../shared/automations/layout.ts';
import { RECIPES, recipeById } from '../../shared/automations/recipes.ts';
import type { Recipe } from '../../shared/automations/recipes.ts';
import { validateGraph } from '../../shared/automations/validate.ts';
import type { Automation, AutomationGraph, AutomationListing } from '../../shared/types.ts';

const NEW = 'new';
/** One not saved yet: a trigger, or a recipe's steps. */
const blank = (recipe?: Recipe): Automation => ({
  id: '',
  name: recipe?.name || 'New automation',
  description: recipe?.description || '',
  graph: recipe ? structuredClone(recipe.graph) : starterGraph(),
  enabled: false,
  cooldownMinutes: 5,
  perDay: 50,
});

// ---------- the list ----------
function AutomationsList() {
  const [list, setList] = useState<AutomationListing[] | null>(null);
  const reload = useCallback(() => void rpc.automations.list().then(setList, () => setList((was) => was || [])), []);
  useEffect(reload, [reload]);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  useServerEvents((ev) => {
    if (!['automations', 'automation-run', 'agents', 'workflows', 'routines', 'project'].includes(ev.type)) return;
    clearTimeout(timer.current);
    timer.current = setTimeout(reload, 150);
  });
  useReconnect(reload);
  const create = () => navigate(`#/automations/${NEW}`);
  if (!list) return <p className="text-dim">Loading automations…</p>;
  return (
    <>
      <p className="lede max-w-[68ch]">
        An automation starts when something happens: a task moves, a post is rejected, a routine fails, a webhook
        arrives. It checks what you tell it to, then does the work: asks an agent, changes a task, drafts a post, or
        waits for your OK.
      </p>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3 border-b border-line pb-4">
        <h2 className="section m-0">{`Your automations${list.length ? ` (${list.length})` : ''}`}</h2>
        <div className="flex flex-wrap items-center gap-2">
          <DomNode as="span" make={() => deletedButton(['automation'], reload)} deps={[reload]} />
          <Button type="button" onClick={create}>
            <Icon name="plus" size={14} />
            New automation
          </Button>
        </div>
      </div>
      {list.length ? (
        <div className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,320px),1fr))] gap-3">
          {list.map((a) => (
            <AutomationCard key={a.id} a={a} />
          ))}
        </div>
      ) : (
        <EmptyState
          icon="zap"
          title="No automations yet."
          action={
            <Button type="button" onClick={create}>
              <Icon name="plus" size={14} />
              Make your first automation
            </Button>
          }
        >
          Example: when a task moves to In review, ask the reviewer to read it. If they say it's good, move it to Done;
          if not, move it back with their comments.
        </EmptyState>
      )}
      <h2 className="section mt-8 mb-4">Start from a recipe</h2>
      <ul
        aria-label="Recipes"
        className="m-0 grid list-none grid-cols-[repeat(auto-fill,minmax(min(100%,320px),1fr))] gap-3 p-0"
      >
        {RECIPES.map((r) => (
          <RecipeCard key={r.id} r={r} />
        ))}
      </ul>
    </>
  );
}

function RecipeCard({ r }: { r: Recipe }) {
  const trigger = triggerOf(r.graph)!;
  return (
    <li data-recipe={r.id} className="flex flex-col gap-3 rounded-box border border-line p-4">
      <div className="flex items-center gap-3">
        <span
          aria-hidden="true"
          className="grid size-9 flex-none place-items-center rounded-[8px] border border-line bg-panel-2 text-dim"
        >
          <Icon name={STEP_ICON[trigger.kind]} size={16} />
        </span>
        <h3 className="m-0 min-w-0 flex-1 text-[14px] font-semibold text-ink">{r.name}</h3>
      </div>
      <p className="m-0 text-[13px] leading-[1.45] text-dim">{r.description}</p>
      <div className="mt-auto flex items-end justify-between gap-3">
        <span className="hint">{r.setup || 'Ready to use'}</span>
        <ButtonLink
          variant="ghost"
          size="small"
          className="flex-none"
          aria-label={`Use ${r.name}`}
          href={`#/automations/${NEW}/${r.id}`}
        >
          Use
        </ButtonLink>
      </div>
    </li>
  );
}

function AutomationCard({ a }: { a: AutomationListing }) {
  // the switch answers at once; the list catches up when the server says it changed
  const [on, setOn] = useState(a.enabled);
  useEffect(() => setOn(a.enabled), [a.enabled]);
  const toggle = async (v: boolean) => {
    setOn(v);
    if (
      !(await attempt(() => rpc.automations.change({ id: a.id, enabled: v }), v ? 'Automation on' : 'Automation off'))
    )
      setOn(!v);
  };
  const trigger = triggerOf(a.graph);
  const last = a.lastRun;
  const look = last ? runLook(last.status) : null;
  return (
    <div className="card glass-plate gap-3 !rounded-[10px] !p-4 hover:shadow-none">
      <div className="flex items-center gap-3">
        <span
          aria-hidden="true"
          className={`grid size-9 flex-none place-items-center rounded-[8px] border ${on ? 'border-accent/25 bg-accent/10 text-accent' : 'border-line bg-panel-2 text-dim'}`}
        >
          <Icon name={trigger ? STEP_ICON[trigger.kind] : 'zap'} size={16} />
        </span>
        <a
          className="min-w-0 flex-1 truncate text-[14px] font-semibold text-ink hover:text-ink hover:underline"
          href={`#/automations/${a.id}`}
        >
          {a.name}
        </a>
        <Switch checked={on} onChange={(v) => void toggle(v)} className="flex-none flex-nowrap">
          <span className="text-[12.5px] font-medium text-dim" title={`Switch ${a.name} ${on ? 'off' : 'on'}`}>
            {on ? 'On' : 'Off'}
          </span>
        </Switch>
      </div>
      <p className="m-0 line-clamp-3 text-[13px] leading-[1.45] text-dim">{a.description || graphSummary(a.graph)}</p>
      <div className="mt-auto flex flex-wrap items-center gap-2 border-t border-line pt-3">
        {last && look ? (
          <>
            <Pill tone={look.tone}>{look.label}</Pill>
            <span className="hint">{ago(last.createdAt)}</span>
          </>
        ) : (
          <span className="hint">Never run</span>
        )}
        {a.problems ? (
          <span className="ml-auto inline-flex items-center gap-1.5 text-[12.5px] font-medium text-red">
            <Icon name="triangle-alert" size={13} />
            Needs a look
          </span>
        ) : null}
      </div>
    </div>
  );
}

// ---------- one automation ----------
function AutomationEditor({ id, recipe }: { id: string; recipe?: string }) {
  const project = useAutomationProject();
  const [saved, setSaved] = useState<Automation | null | 'gone'>(() => (id === NEW ? blank(recipeById(recipe)) : null));
  const load = useCallback(() => {
    if (id !== NEW)
      void rpc.automations.get({ id }).then(setSaved, (e: unknown) => {
        // (only when it's really gone: a failed refresh keeps what you were writing)
        const gone = (e as { status?: number }).status === 404;
        setSaved((was) => (gone || !was ? 'gone' : was));
      });
  }, [id]);
  useEffect(load, [load]);
  // the Brain, another tab or a restored version changed it
  useServerEvents((ev) => ev.type === 'automations' && load());
  useReconnect(load);
  if (saved === 'gone')
    return (
      <p>
        Automation not found. <a href="#/automations">Back to automations</a>
      </p>
    );
  if (!saved || !project) return <p className="text-dim">Loading automation…</p>;
  return <Editor saved={saved} project={project} onSaved={setSaved} />;
}

type Panel = 'steps' | 'runs' | 'settings';
/** What is open in the side panel, over its tabs. */
type Open = { step: string } | { slot: LayoutSlot } | { run: string } | { test: AutomationTest } | 'start' | null;

interface Draft {
  name: string;
  description: string;
  graph: AutomationGraph;
  cooldownMinutes: number;
  perDay: number;
}
const draftOf = ({ name, description, graph, cooldownMinutes, perDay }: Automation): Draft => ({
  name,
  description,
  graph,
  cooldownMinutes,
  perDay,
});

function Editor({
  saved,
  project,
  onSaved,
}: {
  saved: Automation;
  project: AutomationProject;
  onSaved: (a: Automation) => void;
}) {
  const { id } = saved;
  const isNew = !id;
  const was = JSON.stringify(draftOf(saved));
  const [draft, setDraft] = useState(() => draftOf(saved));
  const edits = changedFields(draft, draftOf(saved));
  const dirty = Object.keys(edits).length > 0;
  const settled = useUnsaved(() => dirty);
  const latest = useRef(draft);
  latest.current = draft;
  // what was saved elsewhere shows here, apart from what you are changing
  const base = useRef(saved);
  useEffect(() => {
    const before = draftOf(base.current);
    base.current = saved;
    if (JSON.stringify(before) !== was) setDraft((d) => rebase(d, before, draftOf(saved)));
  }, [was, saved]);

  const { graph } = draft;
  const [panel, setPanel] = useState<Panel>('steps');
  const [open, setOpen] = useState<Open>(null);
  const [busy, setBusy] = useState(false);
  // what happened that you test or run it on: kept while you go back and forth
  const [picked, setPicked] = useState('');
  const runs = useRuns(id);
  const runId = open && typeof open === 'object' && 'run' in open ? open.run : null;
  const run = useRun(runId);
  const test = open && typeof open === 'object' && 'test' in open ? open.test : null;
  const problems = useMemo(() => validateGraph(graph, project.context), [graph, project.context]);
  const wrong = new Set(problems.flatMap((p) => (p.stepId ? [p.stepId] : [])));
  const edit = (g: AutomationGraph) => setDraft((d) => ({ ...d, graph: g }));

  const save = async (more: { enabled?: boolean } = {}): Promise<Automation | null> => {
    if (!draft.name.trim()) return (toast('Give the automation a name', 'warn'), null);
    setBusy(true);
    const out = await attempt(
      () => (isNew ? rpc.automations.create({ ...draft, ...more }) : rpc.automations.change({ ...edits, ...more, id })),
      more.enabled ? 'Automation on' : isNew ? 'Automation added' : 'Saved',
    );
    // what you changed while it saved: still an edit, but a new one's page opens again as the saved one's
    const since = changedFields(latest.current, draft);
    if (out && isNew && Object.keys(since).length)
      await attempt(() => rpc.automations.change({ ...since, id: out.id }));
    setBusy(false);
    if (!out) return null;
    if (isNew) {
      settled();
      navigate(`#/automations/${out.id}`);
      return out;
    }
    base.current = out;
    setDraft((d) => rebase(d, draft, draftOf(out)));
    onSaved(out);
    return out;
  };
  const toggle = async (on: boolean) => {
    // (off is only the switch: half-finished changes stay on the page)
    if (on) return void (await save({ enabled: true }));
    const out = await attempt(() => rpc.automations.change({ id, enabled: false }), 'Automation off');
    if (out) onSaved(out);
  };
  const start = async ({ event, input }: StartWith) => {
    if (dirty && !(await save())) return;
    setBusy(true);
    const r = await attempt(
      () => rpc.automations.run({ id, input, ...(event ? { eventId: event.id } : {}) }),
      'Automation started',
    );
    setBusy(false);
    if (r) (setPanel('runs'), setOpen({ run: r.id }));
  };
  // (the steps as they are on the page, saved or not)
  const tryOut = async (eventId: string, input = '') => {
    setBusy(true);
    const { name, cooldownMinutes, perDay } = draft;
    const found = await attempt(() =>
      rpc.automations.test({
        ...(isNew ? {} : { id }),
        name,
        graph,
        cooldownMinutes,
        perDay,
        input,
        ...(eventId ? { eventId } : {}),
      }),
    );
    setBusy(false);
    if (found) setOpen({ test: found });
  };
  const remove = async () => {
    const ok = await confirmBox(`Delete the automation "${saved.name}"? The tasks and posts it made stay.`, {
      ok: 'Delete',
      danger: true,
    });
    if (!ok || !(await attempt(() => rpc.automations.remove({ id }), 'Deleted'))) return;
    settled();
    navigate('#/automations');
  };

  // put back from History: shown as it is now (changes not saved yet are dropped)
  const showRestored = async () => {
    const now = await attempt(() => rpc.automations.get({ id }));
    if (!now) return;
    base.current = now;
    setDraft(draftOf(now));
    onSaved(now);
  };

  const step =
    open && typeof open === 'object' && 'step' in open ? graph.steps.find((s) => s.id === open.step) : undefined;
  const slot = open && typeof open === 'object' && 'slot' in open ? open.slot : null;
  const pick = (kind: AddableKind) => {
    if (!slot) return;
    const r = addStep(graph, slot.parentId, kind, slot.branch);
    edit(r.graph);
    setOpen({ step: r.id });
  };
  const removeOne = async (stepId: string) => {
    const s = graph.steps.find((x) => x.id === stepId)!;
    const after = stepsFrom(graph, stepId).length - 1;
    if (s.kind.startsWith('condition.') && after > 0) {
      const ok = await confirmBox(
        `Delete "${stepTitle(s)}" and the ${after === 1 ? 'step' : `${after} steps`} after it?`,
        {
          ok: 'Delete',
          danger: true,
        },
      );
      if (!ok) return;
    }
    edit(removeStep(graph, stepId));
    setOpen(null);
  };

  const cantRun = isNew ? 'Save it first.' : problems.length ? 'Fix what needs a look first.' : undefined;
  const cantSwitchOn = problems.length ? 'Fix what needs a look first' : undefined;
  // a run is drawn with the steps it had then
  const shown = run?.graph || graph;
  const back = (label: string, to: Panel | 'start', title: ReactNode, body: ReactNode) => (
    <div className="flex flex-col gap-4">
      <div className="flex items-center gap-2">
        <Button
          type="button"
          variant="ghost"
          size="tiny"
          onClick={() => (to === 'start' ? setOpen(to) : (setPanel(to), setOpen(null)))}
        >
          <Icon name="arrow-left" size={12} />
          {label}
        </Button>
        <h2 className="m-0 min-w-0 flex-1 truncate text-[14px] font-semibold text-ink">{title}</h2>
      </div>
      {body}
    </div>
  );

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-3">
        <ButtonLink variant="ghost" size="small" href="#/automations">
          ← Automations
        </ButtonLink>
        <input
          aria-label="Name"
          className="w-80 max-w-full flex-none text-[15px] font-semibold"
          value={draft.name}
          maxLength={120}
          onChange={(e) => setDraft({ ...draft, name: e.target.value })}
        />
        <Switch
          checked={saved.enabled}
          disabled={busy || (!saved.enabled && !!cantSwitchOn)}
          onChange={(v) => void toggle(v)}
          className="flex-nowrap!"
        >
          <span className="text-[13px] font-medium text-ink" title={saved.enabled ? undefined : cantSwitchOn}>
            {saved.enabled ? 'On' : 'Off'}
          </span>
        </Switch>
        <div className="ml-auto flex items-center gap-2.5">
          {dirty && !isNew ? <span className="text-[12.5px] text-faint">Unsaved changes</span> : null}
          <Button type="button" variant="ghost" disabled={busy} onClick={() => setOpen('start')}>
            <Icon name="play" size={14} />
            Test or run
          </Button>
          <Button
            type="button"
            disabled={busy || (!dirty && !isNew) || (saved.enabled && !!problems.length)}
            title={
              saved.enabled && problems.length ? "It's on: fix what needs a look, or switch it off first" : undefined
            }
            onClick={() => void save()}
          >
            Save
          </Button>
        </div>
      </div>
      <div className="grid h-[max(540px,calc(100dvh-210px))] grid-cols-[minmax(0,1fr)_360px] gap-4 max-lg:h-auto max-lg:grid-cols-1">
        <div className="h-full min-h-0 max-lg:h-[440px]">
          <AutomationCanvas
            key={run ? run.id : test?.preview ? 'test' : 'draft'}
            graph={shown}
            names={project.names}
            marks={run?.steps ?? test?.preview?.steps ?? null}
            problems={run || test ? undefined : wrong}
            selected={step?.id}
            adding={slot}
            readOnly={!!run || !!test?.preview}
            onSelect={(s) => !run && !test?.preview && setOpen({ step: s })}
            onAdd={(s) => setOpen({ slot: s })}
          />
        </div>
        <Plate className="min-h-0 overflow-y-auto rounded-box p-4">
          {step ? (
            back(
              'Steps',
              'steps',
              stepTitle(step),
              <StepForm
                graph={graph}
                step={step}
                project={project}
                problems={problems.filter((p) => p.stepId === step.id)}
                onChange={edit}
                onDelete={() => void removeOne(step.id)}
                extra={
                  step.kind !== 'trigger.webhook' ? null : isNew ? (
                    <p className="hint m-0">Save the automation, then add its webhooks here.</p>
                  ) : (
                    <Webhooks target={{ automationId: id }} name={saved.name}>
                      {saved.enabled ? null : (
                        <p className="hint m-0">While it is off, what arrives is only kept, to test it with.</p>
                      )}
                    </Webhooks>
                  )
                }
              />,
            )
          ) : slot ? (
            back(
              'Steps',
              'steps',
              slot.branch ? `Add a step on ${slot.branch === 'yes' ? 'Yes' : 'No'}` : 'Add a step',
              <AddStep onPick={pick} />,
            )
          ) : runId ? (
            back(
              'Runs',
              'runs',
              'What it did',
              run ? <RunSteps run={run} projectId={project.projectId} /> : <p className="hint m-0">Loading the run…</p>,
            )
          ) : open === 'start' ? (
            back(
              'Steps',
              'steps',
              'Test or run it',
              <StartPanel
                automationId={id}
                graph={graph}
                busy={busy}
                why={cantRun}
                cantTest={problems.length ? 'Fix what needs a look first.' : undefined}
                picked={picked}
                onPick={setPicked}
                onRun={(w) => void start(w)}
                onTest={(w) => void tryOut(w.event?.id || '', w.input)}
              />,
            )
          ) : test ? (
            back(
              'Test or run',
              'start',
              'What it would do',
              <TestResult
                test={test}
                graph={graph}
                projectId={project.projectId}
                onOpen={(e) => (setPicked(e), void tryOut(e))}
              />,
            )
          ) : (
            <Tabs<Panel>
              label="This automation"
              tabs={[
                { value: 'steps', label: 'Steps' },
                { value: 'runs', label: 'Runs' },
                { value: 'settings', label: 'Settings' },
              ]}
              value={panel}
              onChange={setPanel}
            >
              {panel === 'steps' ? (
                <div className="flex flex-col gap-4">
                  {problems.some((p) => !p.stepId) ? (
                    <ul className="m-0 flex list-none flex-col gap-1 rounded-ctl bg-panel-2 px-3 py-2 text-[13px] text-dim">
                      {problems.flatMap((p) => (p.stepId ? [] : [<li key={p.message}>{p.message}.</li>]))}
                    </ul>
                  ) : null}
                  <StepList
                    graph={graph}
                    names={project.names}
                    problems={wrong}
                    onSelect={(s) => setOpen({ step: s })}
                  />
                </div>
              ) : panel === 'runs' ? (
                <RunList runs={runs} onOpen={(r) => setOpen({ run: r })} />
              ) : (
                <div className="flex flex-col gap-5">
                  <Field label="Description">
                    <textarea
                      rows={3}
                      maxLength={500}
                      value={draft.description}
                      placeholder="Optional, shown on its card"
                      onChange={(e) => setDraft({ ...draft, description: e.target.value })}
                    />
                  </Field>
                  <NumberField
                    label="Not again about the same thing for (minutes)"
                    hint="The same task, post or routine doesn't start it again this soon. 0: every time."
                    min={0}
                    max={43_200}
                    value={draft.cooldownMinutes}
                    onChange={(cooldownMinutes) => setDraft({ ...draft, cooldownMinutes })}
                  />
                  <NumberField
                    label="At most this many times a day"
                    hint="Starts from its schedule or by hand don't count."
                    min={1}
                    max={200}
                    value={draft.perDay}
                    onChange={(perDay) => setDraft({ ...draft, perDay })}
                  />
                  {isNew ? null : (
                    <div className="flex flex-wrap items-center gap-2 border-t border-line pt-4">
                      <Button
                        type="button"
                        variant="ghost"
                        size="small"
                        onClick={() => void openHistory('automation', id, { onRestored: () => void showRestored() })}
                      >
                        <Icon name="history" size={13} />
                        History
                      </Button>
                      <Button type="button" variant="danger" size="small" onClick={() => void remove()}>
                        <Icon name="trash-2" size={13} />
                        Delete automation
                      </Button>
                    </div>
                  )}
                </div>
              )}
            </Tabs>
          )}
        </Plate>
      </div>
    </div>
  );
}

export const title = (p: string[]) => (p[0] ? 'Automation' : 'Automations');
export const { render, unmount } = reactPage((p) =>
  p[0] ? (
    <ProjectScoped>
      <AutomationEditor id={p[0]} recipe={p[1]} />
    </ProjectScoped>
  ) : (
    <AutomationsList />
  ),
);
