// What an automation did: its runs, newest first, and one run step by step.
import { useCallback, useEffect, useRef, useState } from 'react';
import { ago, attempt, md } from '../core.ts';
import { openChat } from '../chatwin.tsx';
import { rpc } from '../client/rpc.ts';
import { taskHref } from '../taskboard.tsx';
import { Button, ButtonLink } from '../ui/button.tsx';
import { Pill } from '../ui/marks.tsx';
import { DomNode, Icon, useReconnect, useServerEvents } from '../ui/react.tsx';
import { stepTitle } from '../../shared/automations/describe.ts';
import { outline } from '../../shared/automations/graph.ts';
import type { AutomationGraph, AutomationRun, AutomationRunListing, AutomationStepRun } from '../../shared/types.ts';
import { StepIcon } from './canvas.tsx';
import { runLook, startedBy, stepLook } from './look.ts';
import type { StepMark } from './look.ts';

const LIST = 'm-0 flex list-none flex-col gap-1 p-0';

/** An automation's runs, kept current. null while they load; [] for one that isn't saved yet. */
export function useRuns(automationId: string): AutomationRunListing[] | null {
  const [runs, setRuns] = useState<AutomationRunListing[] | null>(automationId ? null : []);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const load = useCallback(
    () =>
      void rpc.automations.runs.list({ automationId }).then(setRuns, () => {
        setRuns((was) => was || []);
      }),
    [automationId],
  );
  useEffect(() => {
    if (automationId) load();
    return () => clearTimeout(timer.current);
  }, [automationId, load]);
  useServerEvents((ev) => {
    if (ev.type !== 'automation-run' || ev.automationId !== automationId || !automationId) return;
    // (a run says something at every step: a burst loads once)
    clearTimeout(timer.current);
    timer.current = setTimeout(load, 150);
  });
  useReconnect(() => void (automationId && load()));
  return runs;
}

/** One run with its steps, kept current. */
export function useRun(id: string | null): AutomationRun | null {
  const [run, setRun] = useState<AutomationRun | null>(null);
  const wanted = useRef(id);
  wanted.current = id;
  const load = useCallback(() => {
    if (!id) return;
    void rpc.automations.runs.get({ id }).then(
      (r) => wanted.current === id && setRun(r),
      () => {},
    );
  }, [id]);
  useEffect(load, [load]);
  useServerEvents((ev) => ev.type === 'automation-run' && ev.id === id && load());
  useReconnect(load);
  return run?.id === id ? run : null;
}

export function RunList({
  runs,
  onOpen,
}: {
  runs: readonly AutomationRunListing[] | null;
  onOpen: (id: string) => void;
}) {
  if (!runs) return <p className="hint m-0">Loading runs…</p>;
  if (!runs.length) return <p className="hint m-0">It hasn't run yet.</p>;
  return (
    <ol aria-label="Runs" className={LIST}>
      {runs.map((r) => {
        const look = runLook(r.status);
        return (
          <li key={r.id}>
            <button
              type="button"
              data-run={r.id}
              className="flex w-full cursor-pointer flex-col gap-1 rounded-ctl border border-transparent bg-transparent px-2 py-2 text-left transition-colors hover:bg-panel-2 focus-visible:border-accent focus-visible:outline-none"
              onClick={() => onOpen(r.id)}
            >
              <span className="flex w-full items-center gap-2">
                <Pill tone={look.tone} className="flex-none py-0!">
                  {look.label}
                </Pill>
                <span className="min-w-0 flex-1 truncate text-[13px] text-ink">{startedBy(r)}</span>
                <span
                  className="flex-none text-[12px] text-faint tabular-nums"
                  title={r.createdAt ? new Date(r.createdAt).toLocaleString() : undefined}
                >
                  {ago(r.createdAt)}
                </span>
              </span>
              {r.reason ? <span className="line-clamp-2 text-[12px] text-dim">{r.reason}</span> : null}
            </button>
          </li>
        );
      })}
    </ol>
  );
}

/** One run: what each step read, decided or did, and where to see it. */
export function RunSteps({ run, projectId }: { run: AutomationRun; projectId: string }) {
  const look = runLook(run.status);
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-2">
        <Pill tone={look.tone}>{look.label}</Pill>
        <span className="min-w-0 flex-1 truncate text-[13px] text-dim">{`${startedBy(run)} · ${ago(run.createdAt)}`}</span>
        {run.status === 'running' ? (
          <Button
            type="button"
            variant="danger"
            size="tiny"
            onClick={() => void attempt(() => rpc.automations.runs.stop({ id: run.id }), 'Stopped')}
          >
            Stop
          </Button>
        ) : null}
      </div>
      {run.reason ? (
        <p
          className={`m-0 rounded-ctl px-3 py-2 text-[13px] ${run.status === 'failed' ? 'bg-red/8 text-red' : 'bg-panel-2 text-dim'}`}
        >
          {run.reason}
        </p>
      ) : null}
      <StepRows label="What it did" graph={run.graph} steps={run.steps} said={run.reason} projectId={projectId} />
    </div>
  );
}

/** The steps a run or a test went through, each with what it read, decided or did. */
export function StepRows({
  label,
  graph,
  steps,
  said,
  projectId,
}: {
  label: string;
  graph: AutomationGraph;
  steps: Record<string, StepMark & Partial<Pick<AutomationStepRun, 'output' | 'link'>>>;
  /** already shown above: not said again */
  said?: string;
  projectId: string;
}) {
  return (
    <ol aria-label={label} className={LIST}>
      {outline(graph)
        .filter(({ step }) => steps[step.id] && steps[step.id].status !== 'skipped')
        .map(({ step }) => {
          const s = steps[step.id];
          const at = stepLook(s);
          return (
            <li key={step.id} data-step-run={step.id} className="flex gap-2.5 py-1.5">
              <StepIcon kind={step.kind} small />
              <div className="flex min-w-0 flex-1 flex-col gap-1.5">
                <div className="flex min-h-7 items-center gap-2">
                  <span className="min-w-0 flex-1 truncate text-[13px] font-medium text-ink">{stepTitle(step)}</span>
                  <Pill tone={at.tone} className="flex-none py-0!">
                    {at.label}
                  </Pill>
                </div>
                {s.note && s.note !== said ? (
                  <p className="m-0 text-[12.5px] leading-normal wrap-anywhere text-dim">{s.note}</p>
                ) : null}
                {s.output ? (
                  <div className="max-h-60 overflow-y-auto rounded-ctl border border-line bg-panel-2/50 px-3 py-2 text-[13px] leading-relaxed text-ink [&_.md>:first-child]:mt-0 [&_.md>:last-child]:mb-0">
                    <DomNode make={() => md(s.output || '')} deps={[s.output]} />
                  </div>
                ) : null}
                <StepLink link={s.link} projectId={projectId} />
              </div>
            </li>
          );
        })}
    </ol>
  );
}

function StepLink({ link, projectId }: { link: AutomationStepRun['link']; projectId: string }) {
  if (!link) return null;
  if (link.kind === 'team')
    return (
      <Button
        type="button"
        variant="ghost"
        size="tiny"
        className="self-start"
        onClick={() => openChat('team', link.id)}
      >
        <Icon name="message-square" size={12} />
        Team chat
      </Button>
    );
  const to = {
    chat: { href: `#/agents/${link.agentId}/${link.id}`, label: 'Chat', icon: 'message-square' },
    task: { href: taskHref({ projectId, id: link.id }), label: 'Task', icon: 'kanban' },
    routine: { href: `#/routines/${link.id}`, label: 'Routine', icon: 'repeat' },
    post: { href: '#/outbox', label: 'Outbox', icon: 'send' },
  }[link.kind];
  return (
    <ButtonLink variant="ghost" size="tiny" className="self-start" href={to.href}>
      <Icon name={to.icon} size={12} />
      {to.label}
    </ButtonLink>
  );
}
