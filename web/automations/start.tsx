// Tests an automation or runs it by hand: on something that happened lately, for one that starts when something
// happens, or with a few words of your own.
import { useEffect, useState } from 'react';
import { ago } from '../core.ts';
import { rpc } from '../client/rpc.ts';
import { Button } from '../ui/button.tsx';
import { Field } from '../ui/controls.tsx';
import { Icon } from '../ui/react.tsx';
import { triggerOf } from '../../shared/automations/graph.ts';
import { eventLabel, listensFor, wouldStart } from '../../shared/automations/replay.ts';
import type { AutomationEvent, AutomationGraph } from '../../shared/types.ts';

export interface StartWith {
  event: AutomationEvent | null;
  input: string;
}

export function StartPanel({
  automationId,
  graph,
  busy,
  why,
  cantTest,
  picked,
  onPick,
  onRun,
  onTest,
}: {
  /** '' while it isn't saved */
  automationId: string;
  graph: AutomationGraph;
  busy: boolean;
  /** Why it can't run now. */
  why?: string;
  /** Why it can't even be tested. */
  cantTest?: string;
  /** What happened that it is tested or run on, by id. */
  picked: string;
  onPick: (eventId: string) => void;
  onRun: (w: StartWith) => void;
  /** event null: on nothing in particular, or on all that happened. */
  onTest: (w: StartWith) => void;
}) {
  const t = triggerOf(graph);
  const byEvent = t?.kind === 'trigger.event' || t?.kind === 'trigger.webhook';
  const [events, setEvents] = useState<AutomationEvent[] | null>(null);
  const [input, setInput] = useState('');
  useEffect(() => {
    if (!byEvent) return;
    let live = true;
    void rpc.automations.events(automationId ? { automationId } : {}).then(
      (list) => live && setEvents(list),
      () => live && setEvents([]),
    );
    return () => void (live = false);
  }, [byEvent, automationId]);
  // (what could start it; what only its checks turn down stays in the list, to see that they do)
  const fitting = (events || []).filter((e) => listensFor(graph, e));
  const event = fitting.find((e) => e.id === picked) || null;
  const ready = !byEvent || !!event;
  return (
    <div className="flex flex-col gap-4">
      {byEvent ? (
        !events ? (
          <p className="hint m-0">Loading what happened…</p>
        ) : fitting.length ? (
          <div
            role="radiogroup"
            aria-label="What happened"
            className="-mx-1 flex max-h-96 flex-col gap-0.5 overflow-y-auto px-1"
          >
            {fitting.slice(0, 40).map((e) => (
              <button
                key={e.id}
                type="button"
                role="radio"
                aria-checked={e.id === picked}
                data-event={e.id}
                onClick={() => onPick(e.id)}
                className={`flex w-full cursor-pointer flex-col gap-0.5 rounded-ctl border px-2.5 py-2 text-left transition-colors focus-visible:border-accent focus-visible:outline-none ${e.id === picked ? 'border-accent bg-accent/6' : 'border-transparent bg-transparent hover:bg-panel-2'}`}
              >
                <span className="flex w-full items-center gap-2 text-[12px] text-dim">
                  <span className="flex-1">{eventLabel(e)}</span>
                  <span className="tabular-nums">{ago(e.at)}</span>
                </span>
                <span className="w-full truncate text-[13px] font-medium text-ink">{e.subject.title}</span>
                {wouldStart(graph, e) ? null : (
                  <span className="text-[12px] text-dim">Its checks would turn this down.</span>
                )}
              </button>
            ))}
          </div>
        ) : (
          <p className="hint m-0">
            {t?.kind === 'trigger.webhook'
              ? 'Nothing its webhooks sent is kept. Add a webhook under what starts it, have it send something (this also works while the automation is off), then come back.'
              : 'Nothing like that has happened here yet. Do it once (add a task, move one), then come back.'}
          </p>
        )
      ) : (
        <Field label="Words for this run (optional)" hint="Steps can use them as {{input}}.">
          <textarea rows={3} value={input} onChange={(e) => setInput(e.target.value)} />
        </Field>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <Button
          type="button"
          disabled={busy || !ready || !!cantTest}
          title={cantTest}
          onClick={() => onTest({ event, input: input.trim() })}
        >
          <Icon name="test-tube" size={14} />
          Test
        </Button>
        {byEvent ? (
          <Button
            type="button"
            variant="ghost"
            disabled={busy || !fitting.length || !!cantTest}
            title={cantTest}
            onClick={() => onTest({ event: null, input: '' })}
          >
            <Icon name="history" size={14} />
            Test on all of them
          </Button>
        ) : null}
        <Button
          type="button"
          variant="ghost"
          disabled={busy || !ready || !!why}
          title={why}
          onClick={() => onRun({ event, input: input.trim() })}
        >
          <Icon name="play" size={14} />
          Run now
        </Button>
      </div>
      <p className="hint m-0">
        A test only shows what it would do. {why || 'Run now does everything for real, also while it is switched off.'}
      </p>
    </div>
  );
}
