// How the state of a step and of a run reads on the page: its words, tone and icon.
import type { PillTone } from '../ui/classes.ts';
import type { PreviewStatus } from '../../shared/automations/run.ts';
import type { AutomationRunListing, AutomationRunStatus, AutomationStepRun } from '../../shared/types.ts';

export interface Look {
  label: string;
  tone: PillTone;
  icon: string;
}
/** What a step shows on the canvas: from a run, or from a test. */
export interface StepMark {
  status: AutomationStepRun['status'] | PreviewStatus;
  note?: string;
}

const STEP_LOOK: Record<StepMark['status'], Look> = {
  matched: { label: 'Started it', tone: 'ok', icon: 'circle-check' },
  starts: { label: 'Would start', tone: 'ok', icon: 'circle-check' },
  yes: { label: 'Yes', tone: 'ok', icon: 'circle-check' },
  no: { label: 'No', tone: 'dim', icon: 'minus' },
  running: { label: 'Working', tone: 'info', icon: 'circle-half' },
  'needs-you': { label: 'Needs you', tone: 'warn', icon: 'hand' },
  done: { label: 'Done', tone: 'ok', icon: 'circle-check' },
  failed: { label: 'Failed', tone: 'bad', icon: 'circle-x' },
  stopped: { label: 'Stopped', tone: 'warn', icon: 'square' },
  skipped: { label: 'Skipped', tone: 'dim', icon: 'minus' },
  depends: { label: 'Would ask', tone: 'info', icon: 'circle-half' },
  would: { label: 'Would run', tone: 'ok', icon: 'circle-check' },
  maybe: { label: 'Might run', tone: 'info', icon: 'circle-half' },
};
export const stepLook = (m: StepMark | undefined): Look =>
  m ? STEP_LOOK[m.status] : { label: 'Not reached', tone: 'dim', icon: 'circle-dashed' };

const RUN_LOOK: Record<AutomationRunStatus, Look> = {
  running: { label: 'Running', tone: 'info', icon: 'circle-half' },
  done: { label: 'Done', tone: 'ok', icon: 'circle-check' },
  failed: { label: 'Failed', tone: 'bad', icon: 'circle-x' },
  stopped: { label: 'Stopped', tone: 'warn', icon: 'square' },
  skipped: { label: 'Held back', tone: 'dim', icon: 'minus' },
};
export const runLook = (s: AutomationRunStatus): Look => RUN_LOOK[s];

/** What started a run, in a few words. */
export function startedBy(r: Pick<AutomationRunListing, 'trigger' | 'event' | 'input'>): string {
  if (r.event) return r.event.subject.title;
  if (r.trigger === 'schedule') return 'On its schedule';
  return r.input ? `Run now: ${r.input}` : 'Run now';
}
