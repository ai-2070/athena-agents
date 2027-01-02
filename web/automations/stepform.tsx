// One step's settings. Every change shows on the picture at once; Save on the page keeps it.
import { useRef } from 'react';
import type { ReactNode } from 'react';
import { assigneeChoices, priorityChoices, statusChoices, STATUSES } from '../taskboard.tsx';
import type { Choice } from '../taskboard.tsx';
import { scheduleEditor } from '../schedule.tsx';
import { Button } from '../ui/button.tsx';
import { ChipSet, Field, Segmented, Switch } from '../ui/controls.tsx';
import { DomNode, Icon } from '../ui/react.tsx';
import { stepTitle } from '../../shared/automations/describe.ts';
import { EVENTS, EVENT_TYPES } from '../../shared/automations/events.ts';
import {
  changeStep,
  changeTrigger,
  isCondition,
  isTrigger,
  stepsBefore,
  stepsFrom,
  triggerOf,
} from '../../shared/automations/graph.ts';
import type { TriggerKind } from '../../shared/automations/graph.ts';
import type { AutomationProblem } from '../../shared/automations/validate.ts';
import type {
  AutomationGraph,
  AutomationStep,
  TasksConditionStep,
  BoardPriority,
  BoardStatus,
  DraftStep,
} from '../../shared/types.ts';
import { ChecksEditor, NumberField, Select, TagsBox, TextBox } from './fields.tsx';
import type { AutomationProject } from './project.ts';

export const TRIGGERS: { value: TriggerKind; label: string; icon: string }[] = [
  { value: 'trigger.event', label: 'When something happens', icon: 'zap' },
  { value: 'trigger.schedule', label: 'On a schedule', icon: 'clock' },
  { value: 'trigger.webhook', label: 'When a webhook arrives', icon: 'webhook' },
  { value: 'trigger.manual', label: 'Only when I run it', icon: 'play' },
];
const PLATFORMS: { value: DraftPlatform; label: string }[] = [
  { value: 'x', label: 'X' },
  { value: 'telegram', label: 'Telegram' },
  { value: 'slack', label: 'Slack' },
  { value: 'discord', label: 'Discord' },
];
type DraftPlatform = DraftStep['config']['platform'];
const SAME = 'same';

export function StepForm({
  graph,
  step,
  project,
  problems,
  onChange,
  onDelete,
  extra,
}: {
  graph: AutomationGraph;
  step: AutomationStep;
  project: AutomationProject;
  problems: readonly AutomationProblem[];
  onChange: (g: AutomationGraph) => void;
  onDelete: () => void;
  /** Shown under a trigger's settings (the webhooks that start it). */
  extra?: ReactNode;
}) {
  const after = stepsFrom(graph, step.id).length - 1;
  return (
    <div className="flex flex-col gap-5">
      {problems.length ? (
        <ul className="m-0 flex list-none flex-col gap-1 rounded-ctl bg-red/8 px-3 py-2 text-[13px] text-red">
          {problems.map((p) => (
            <li key={p.message}>{p.message}.</li>
          ))}
        </ul>
      ) : null}
      {isTrigger(step) ? (
        <Select
          label="What starts it"
          value={step.kind}
          choices={TRIGGERS.map((t) => ({ value: t.value, label: t.label, mark: <Icon name={t.icon} size={14} /> }))}
          onChange={(k) => onChange(changeTrigger(graph, k as TriggerKind))}
        />
      ) : null}
      <Settings
        key={`${step.id}:${step.kind}`}
        graph={graph}
        step={step}
        project={project}
        set={(s) => onChange(changeStep(graph, s))}
      />
      {isTrigger(step) ? extra : null}
      <Field label="Name on its card">
        <input
          value={step.label || ''}
          maxLength={80}
          placeholder={stepTitle({ ...step, label: undefined })}
          onChange={(e) => {
            const { label: _label, ...rest } = step;
            onChange(changeStep(graph, (e.target.value ? { ...rest, label: e.target.value } : rest) as AutomationStep));
          }}
        />
      </Field>
      {isTrigger(step) ? null : (
        <Button type="button" variant="danger" size="small" className="self-start" onClick={onDelete}>
          <Icon name="trash-2" size={13} />
          {isCondition(step) && after
            ? `Delete it and the ${after === 1 ? 'step' : `${after} steps`} after it`
            : 'Delete step'}
        </Button>
      )}
    </div>
  );
}

type ScheduleStep = Extract<AutomationStep, { kind: 'trigger.schedule' }>;
/** When it runs. The editor is made once for the step, so it reads the step and how to change it as they are now: its
 *  name may have changed since. It is made again when the schedule changed other than here (another tab, the Brain). */
function ScheduleBox({ step, set }: { step: ScheduleStep; set: (s: AutomationStep) => void }) {
  const now = useRef({ step, set });
  now.current = { step, set };
  const schedule = JSON.stringify(step.config.schedule);
  const made = useRef({ schedule, version: 0 });
  if (made.current.schedule !== schedule) made.current = { schedule, version: made.current.version + 1 };
  return (
    <DomNode
      make={() => {
        // (the editor changes its own copy in place)
        const item = { schedule: structuredClone(step.config.schedule) };
        const changed = () => {
          made.current.schedule = JSON.stringify(item.schedule);
          now.current.set({ ...now.current.step, config: { schedule: structuredClone(item.schedule) } });
        };
        return scheduleEditor(item, changed, {
          inputLabel: 'Words for this run (optional)',
          inputHint: 'Steps can use them as {{input}}.',
          showToggle: false,
          manual: false,
        });
      }}
      deps={[step.id, made.current.version]}
    />
  );
}

function Settings({
  graph,
  step: s,
  project,
  set,
}: {
  graph: AutomationGraph;
  step: AutomationStep;
  project: AutomationProject;
  set: (s: AutomationStep) => void;
}) {
  const who = assigneeChoices(project.people, project.projectId);
  const workers = who.filter((c) => c.value.includes(':'));
  const text = { graph, stepId: s.id };
  const checks = { graph, stepId: s.id, project };
  switch (s.kind) {
    case 'trigger.event':
      return (
        <>
          <Field label="Any of these" group="automation-events">
            <ChipSet
              label="What happens"
              options={EVENT_TYPES.map((e) => ({ value: e, label: EVENTS[e].label }))}
              value={s.config.events}
              onChange={(events) => set({ ...s, config: { ...s.config, events } })}
            />
          </Field>
          <ChecksEditor
            optional
            value={s.config.only}
            onChange={(only) => set({ ...s, config: { ...s.config, only } })}
            {...checks}
          />
        </>
      );
    case 'trigger.schedule':
      return <ScheduleBox step={s} set={set} />;
    case 'trigger.webhook':
      return (
        <ChecksEditor optional value={s.config.only} onChange={(only) => set({ ...s, config: { only } })} {...checks} />
      );
    case 'trigger.manual':
      return <p className="hint m-0">It runs only when you press Run now, or ask the Brain to.</p>;
    case 'condition.values':
      return <ChecksEditor value={s.config} onChange={(config) => set({ ...s, config })} {...checks} />;
    case 'condition.tasks': {
      const c = s.config;
      const put = (more: Partial<typeof c>) => set({ ...s, config: { ...c, ...more } });
      return (
        <>
          <Segmented
            label="What has to be true"
            options={[
              { value: 'yes', label: 'There are tasks' },
              { value: 'no', label: "There aren't any" },
            ]}
            value={c.has ? 'yes' : 'no'}
            onChange={(v) => put({ has: v === 'yes' })}
          />
          {c.has ? (
            <NumberField
              label="At least"
              min={1}
              max={1000}
              value={c.atLeast}
              onChange={(atLeast) => put({ atLeast })}
            />
          ) : null}
          <Field label="In these columns" hint="None picked: every task that isn't done." group="automation-columns">
            <ChipSet
              label="Columns"
              options={STATUSES.map((x) => ({ value: x.value, label: x.label }))}
              value={c.statuses}
              onChange={(statuses) => put({ statuses })}
            />
          </Field>
          <Select
            label="Assigned to"
            value={c.assignee}
            choices={[{ value: '', label: 'Anyone' }, ...who.slice(1)]}
            onChange={(assignee) => put({ assignee })}
            gone="Not here any more"
          />
          <Field label="With the tag">
            <input value={c.tag} placeholder="Any" onChange={(e) => put({ tag: e.target.value })} />
          </Field>
          <Segmented<TasksConditionStep['config']['from']>
            label="Who made them"
            options={[
              { value: 'this_automation', label: 'Made by this automation' },
              { value: 'anywhere', label: 'All tasks' },
            ]}
            value={c.from}
            onChange={(from) => put({ from })}
          />
        </>
      );
    }
    case 'condition.ask':
      return (
        <>
          <Select
            label="Who decides"
            value={s.config.agentId && `agent:${s.config.agentId}`}
            choices={workers.filter((c) => c.value.startsWith('agent:'))}
            onChange={(v) => set({ ...s, config: { ...s.config, agentId: v.slice('agent:'.length) } })}
            gone="Not here any more"
          />
          <TextBox
            label="Question"
            placeholder="Is this urgent? {{task.title}}"
            hint="Ask it so the answer is yes or no."
            value={s.config.question}
            onChange={(question) => set({ ...s, config: { ...s.config, question } })}
            {...text}
          />
        </>
      );
    case 'action.create_task': {
      const c = s.config;
      const put = (more: Partial<typeof c>) => set({ ...s, config: { ...c, ...more } });
      return (
        <>
          <TextBox label="Title" rows={2} value={c.title} onChange={(title) => put({ title })} {...text} />
          <TextBox
            label="Description"
            value={c.description}
            onChange={(description) => put({ description })}
            {...text}
          />
          <Select
            label="Assigned to"
            value={c.assignee}
            choices={who}
            onChange={(assignee) => put({ assignee })}
            gone="Not here any more"
          />
          <div className="grid grid-cols-2 gap-3">
            <Select
              label="Column"
              value={c.status}
              choices={statusChoices()}
              onChange={(v) => put({ status: v as BoardStatus })}
            />
            <Select
              label="Priority"
              value={c.priority}
              choices={priorityChoices()}
              onChange={(v) => put({ priority: v as BoardPriority })}
            />
          </div>
          {c.assignee && c.assignee !== 'you' ? (
            <p className="hint m-0">
              {c.status === 'in_progress'
                ? 'They start on it at once.'
                : 'They start on it when it moves to In progress.'}
            </p>
          ) : null}
          <TagsBox label="Tags" value={c.tags} onChange={(tags) => put({ tags })} />
          <Switch checked={c.onlyOneOpen} onChange={(onlyOneOpen) => put({ onlyOneOpen })} className="flex-nowrap!">
            Not again while the last one about the same thing is open
          </Switch>
        </>
      );
    }
    case 'action.change_task': {
      const c = s.config;
      // (left out: it stays as it is)
      const put = (more: Partial<typeof c>) => {
        const config = { ...c, ...more };
        for (const k of ['status', 'priority', 'assignee'] as const) if (config[k] === undefined) delete config[k];
        set({ ...s, config });
      };
      const t = triggerOf(graph);
      const aboutTask = t?.kind === 'trigger.event' && t.config.events.some((e) => EVENTS[e].group === 'task');
      const tasks: Choice[] = [
        ...(aboutTask ? [{ value: 'trigger', label: 'The task that started this' }] : []),
        ...stepsBefore(graph, s.id)
          .filter((x) => x.kind === 'action.create_task')
          .map((x) => ({ value: x.id, label: `The one from "${stepTitle(x)}"` })),
      ];
      const same = { value: SAME, label: 'Leave as it is' };
      const orSame = (v: string) => (v === SAME ? undefined : v);
      return (
        <>
          <Select
            label="Which task"
            value={c.task}
            choices={tasks}
            onChange={(task) => put({ task })}
            gone="Choose a task"
          />
          <Select
            label="Move it to"
            value={c.status ?? SAME}
            choices={[same, ...statusChoices()]}
            onChange={(v) => put({ status: orSame(v) as BoardStatus | undefined })}
          />
          <Select
            label="Assign it to"
            value={c.assignee ?? SAME}
            choices={[same, ...who]}
            onChange={(v) => put({ assignee: orSame(v) })}
            gone="Not here any more"
          />
          <Select
            label="Priority"
            value={c.priority ?? SAME}
            choices={[same, ...priorityChoices()]}
            onChange={(v) => put({ priority: orSame(v) as BoardPriority | undefined })}
          />
          <TagsBox label="Add tags" value={c.addTags} onChange={(addTags) => put({ addTags })} />
          <TagsBox label="Take tags off" value={c.removeTags} onChange={(removeTags) => put({ removeTags })} />
          <TextBox label="Comment" rows={3} value={c.comment} onChange={(comment) => put({ comment })} {...text} />
        </>
      );
    }
    case 'action.ask':
      return (
        <>
          <Select
            label="Who to ask"
            value={s.config.who}
            choices={workers}
            onChange={(v) => set({ ...s, config: { ...s.config, who: v } })}
            gone="Not here any more"
            hint={
              s.config.who.startsWith('team:')
                ? "It's posted in the team's chat, and the automation goes on without waiting for the answer."
                : 'The automation waits for the answer.'
            }
          />
          <TextBox
            label="What to do"
            rows={7}
            placeholder="Review this and say what is missing: {{task.title}}"
            value={s.config.instruction}
            onChange={(instruction) => set({ ...s, config: { ...s.config, instruction } })}
            {...text}
          />
        </>
      );
    case 'action.routine':
      return (
        <>
          <Select
            label="Routine"
            value={s.config.routineId}
            choices={project.routines.map((r) => ({
              value: r.id,
              label: r.name,
              mark: <Icon name="repeat" size={14} />,
            }))}
            onChange={(routineId) => set({ ...s, config: { ...s.config, routineId } })}
            hint="It starts, and the automation goes on without waiting for it."
            gone="Not here any more"
          />
          <TextBox
            label="Words to add (optional)"
            rows={3}
            value={s.config.input}
            onChange={(input) => set({ ...s, config: { ...s.config, input } })}
            {...text}
          />
        </>
      );
    case 'action.approval':
      return (
        <TextBox
          label="What you get to read"
          rows={5}
          hint="You can change it before you say yes; later steps get your version. After a day without an answer, the run ends."
          value={s.config.message}
          onChange={(message) => set({ ...s, config: { message } })}
          {...text}
        />
      );
    case 'action.draft': {
      const c = s.config;
      const put = (more: Partial<typeof c>) => set({ ...s, config: { ...c, ...more } });
      return (
        <>
          <Select
            label="Where it goes"
            value={c.platform}
            choices={PLATFORMS}
            onChange={(v) => put({ platform: v as DraftPlatform, account: '' })}
            hint="It waits in the Outbox until you approve it, always."
          />
          {c.platform === 'x' ? (
            <Field label="X account">
              <input
                value={c.account}
                placeholder="The first one connected"
                onChange={(e) => put({ account: e.target.value })}
              />
            </Field>
          ) : null}
          <TextBox
            label="Text"
            rows={6}
            value={c.text}
            onChange={(v) => put({ text: v })}
            hint={c.platform === 'x' ? 'A line with only --- starts the next post of a thread.' : undefined}
            {...text}
          />
        </>
      );
    }
    case 'action.notify':
      return (
        <TextBox
          label="Message"
          rows={3}
          value={s.config.text}
          onChange={(v) => set({ ...s, config: { text: v } })}
          {...text}
        />
      );
  }
}
