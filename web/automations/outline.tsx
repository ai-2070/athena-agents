// The steps as a list beside the picture, and the list of steps to add.
import type { ReactNode } from 'react';
import { Icon } from '../ui/react.tsx';
import { STEP_ICON, stepSubtitle, stepTitle } from '../../shared/automations/describe.ts';
import type { Names } from '../../shared/automations/describe.ts';
import { ADDABLE, ADDABLE_KINDS, outline } from '../../shared/automations/graph.ts';
import type { AddableKind } from '../../shared/automations/graph.ts';
import type { AutomationGraph } from '../../shared/types.ts';
import { StepIcon } from './canvas.tsx';

const ROW =
  'flex w-full cursor-pointer items-center gap-2.5 rounded-ctl border border-transparent bg-transparent px-2 py-1.5 text-left transition-colors hover:bg-panel-2 focus-visible:border-accent focus-visible:outline-none';
// how far a step under a question's Yes or No is set in
const INDENT = ['', 'ml-4', 'ml-8', 'ml-12', 'ml-16'];

export function StepList({
  graph,
  names,
  problems,
  onSelect,
}: {
  graph: AutomationGraph;
  names: Names;
  problems: ReadonlySet<string>;
  onSelect: (id: string) => void;
}) {
  return (
    <ol aria-label="Steps" className="m-0 flex list-none flex-col gap-0.5 p-0">
      {outline(graph).map(({ step, depth, branch }) => (
        <li key={step.id} className={INDENT[Math.min(depth, INDENT.length - 1)]}>
          <button type="button" className={ROW} onClick={() => onSelect(step.id)}>
            <StepIcon kind={step.kind} small />
            <span className="min-w-0 flex-1">
              <span className="flex items-center gap-1.5 text-[13px] leading-snug font-medium text-ink">
                {branch ? <span className="flex-none text-dim">{branch === 'yes' ? 'Yes:' : 'No:'}</span> : null}
                <span className="truncate">{stepTitle(step)}</span>
              </span>
              <span className="block truncate text-[12px] text-dim">{stepSubtitle(step, names)}</span>
            </span>
            {problems.has(step.id) ? (
              <span className="flex-none text-red" title="Needs a look">
                <Icon name="triangle-alert" size={14} />
              </span>
            ) : null}
          </button>
        </li>
      ))}
    </ol>
  );
}

export function AddStep({ onPick }: { onPick: (kind: AddableKind) => void }) {
  const group = (title: string, prefix: string): ReactNode => (
    <div>
      <h3 className="m-0 mb-1 px-2 text-[12.5px] font-medium text-dim">{title}</h3>
      {ADDABLE_KINDS.filter((k) => k.startsWith(prefix)).map((kind) => (
        <button key={kind} type="button" data-kind={kind} className={ROW} onClick={() => onPick(kind)}>
          <span
            aria-hidden="true"
            className="grid size-7 flex-none place-items-center rounded-[7px] border border-line bg-panel-2 text-dim"
          >
            <Icon name={STEP_ICON[kind]} size={14} />
          </span>
          <span className="min-w-0">
            <span className="block text-[13px] leading-snug font-medium text-ink">{ADDABLE[kind].label}</span>
            <span className="block text-[12px] leading-snug text-dim">{ADDABLE[kind].hint}</span>
          </span>
        </button>
      ))}
    </div>
  );
  return (
    <div className="flex flex-col gap-4">
      {group('Do something', 'action.')}
      {group('Ask a question, then go one way or the other', 'condition.')}
    </div>
  );
}
