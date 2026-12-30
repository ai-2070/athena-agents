// What a test found: what an automation would do about one thing that happened, or how often it would have started
// lately. Nothing ran.
import { ago } from '../core.ts';
import { Pill } from '../ui/marks.tsx';
import { stepTitle } from '../../shared/automations/describe.ts';
import { outline } from '../../shared/automations/graph.ts';
import type { AutomationTest, Replay } from '../../shared/automations/replay.ts';
import type { AutomationGraph } from '../../shared/types.ts';
import { StepIcon } from './canvas.tsx';
import { StepRows } from './runs.tsx';

const times = (n: number) => (n === 1 ? 'once' : n === 2 ? 'twice' : `${n} times`);
const NOTE = 'hint m-0';

export function TestResult({
  test,
  graph,
  projectId,
  onOpen,
}: {
  test: AutomationTest;
  graph: AutomationGraph;
  projectId: string;
  /** Tests it on one of the starts it lists. */
  onOpen: (eventId: string) => void;
}) {
  if (test.replay) return <ReplayResult replay={test.replay} graph={graph} onOpen={onOpen} />;
  const p = test.preview!;
  const trigger = outline(graph)[0]?.step;
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-2">
        <Pill tone={p.starts ? 'ok' : 'dim'}>{p.starts ? 'It would start' : "It wouldn't start"}</Pill>
        {test.event ? (
          <span className="min-w-0 flex-1 truncate text-[13px] text-dim">
            {`${test.event.subject.title} · ${ago(test.event.at)}`}
          </span>
        ) : null}
      </div>
      {p.starts ? (
        <StepRows label="What it would do" graph={graph} steps={p.steps} projectId={projectId} />
      ) : (
        <p className="m-0 rounded-ctl bg-panel-2 px-3 py-2 text-[13px] wrap-anywhere text-dim">
          {(trigger && p.steps[trigger.id]?.note) || "This wouldn't start it."}
        </p>
      )}
      {p.starts && !p.actions.length ? <p className={NOTE}>It would do nothing.</p> : null}
      <p className={NOTE}>
        Nothing was changed and nobody was asked. The board is read as it is now, and its limits on how often don't
        count here.
      </p>
    </div>
  );
}

function ReplayResult({
  replay: r,
  graph,
  onOpen,
}: {
  replay: Replay;
  graph: AutomationGraph;
  onOpen: (eventId: string) => void;
}) {
  if (!r.events) return <p className={NOTE}>What it waits for hasn't happened here lately.</p>;
  const acts = outline(graph).filter(({ step }) => r.actions[step.id]);
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-1">
        <p className="m-0 text-[14px] font-medium text-ink">
          {r.starts.length ? `It would have started ${times(r.starts.length)}.` : "It wouldn't have started."}
        </p>
        <p className="m-0 text-[12.5px] leading-normal text-dim">
          {[
            `What it waits for happened ${times(r.events)}${r.since ? ` since ${new Date(r.since).toLocaleDateString()}` : ''}`,
            ...(r.turnedDown ? [`its checks turned down ${r.turnedDown}`] : []),
            ...(r.heldBack ? [`its limits held back ${r.heldBack}`] : []),
          ].join('; ')}
          .
        </p>
      </div>
      {acts.length ? (
        <ul aria-label="What it would have done" className="m-0 flex list-none flex-col gap-1 p-0">
          {acts.map(({ step }) => {
            const n = r.actions[step.id];
            return (
              <li key={step.id} data-step-count={step.id} className="flex min-h-9 items-center gap-2.5">
                <StepIcon kind={step.kind} small />
                <span className="min-w-0 flex-1 truncate text-[13px] text-ink">{stepTitle(step)}</span>
                <span className="flex-none text-[12.5px] text-dim">
                  {[...(n.would ? [times(n.would)] : []), ...(n.maybe ? [`maybe ${times(n.maybe)}`] : [])].join(', ')}
                </span>
              </li>
            );
          })}
        </ul>
      ) : null}
      {r.starts.length ? (
        <div className="flex flex-col gap-1.5 border-t border-line pt-4">
          <h3 className="m-0 text-[12.5px] font-medium text-dim">When it would have started</h3>
          <ol className="-mx-1 my-0 flex max-h-80 list-none flex-col gap-0.5 overflow-y-auto p-0 px-1">
            {r.starts.map((s) => (
              <li key={s.eventId}>
                <button
                  type="button"
                  data-replay={s.eventId}
                  className="flex w-full cursor-pointer items-center gap-2 rounded-ctl border border-transparent bg-transparent px-2 py-1.5 text-left text-[13px] transition-colors hover:bg-panel-2 focus-visible:border-accent focus-visible:outline-none"
                  onClick={() => onOpen(s.eventId)}
                >
                  <span className="min-w-0 flex-1 truncate text-ink">{s.title}</span>
                  <span className="flex-none text-[12px] text-faint">{`${s.what} · ${ago(s.at)}`}</span>
                </button>
              </li>
            ))}
          </ol>
        </div>
      ) : null}
      <p className={NOTE}>
        Nothing was changed and nobody was asked. The board is read as it is now, not as it was then.
      </p>
    </div>
  );
}
