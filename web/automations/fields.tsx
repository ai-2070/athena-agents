// The boxes the steps' settings are made of: a text that can name things, a choice, and what is checked.
import { useEffect, useId, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { assigneeChoices } from '../taskboard.tsx';
import type { Choice } from '../taskboard.tsx';
import { Button, IconButton, buttonClass } from '../ui/button.tsx';
import { Field, Segmented } from '../ui/controls.tsx';
import { Dropdown, DropdownContent, DropdownItem, DropdownTrigger } from '../ui/dropdown.tsx';
import { Icon } from '../ui/react.tsx';
import { SelectControl } from '../ui/select.tsx';
import { stepTitle } from '../../shared/automations/describe.ts';
import {
  COMMON,
  FIELDS,
  OP_NAMES,
  TEXT_ONLY,
  WEBHOOK_FIELDS,
  fieldInfo,
  isWebhookPath,
  needsValue,
  opsFor,
} from '../../shared/automations/events.ts';
import { namesFor } from '../../shared/automations/validate.ts';
import type { AutomationChecks, AutomationClause, AutomationGraph, AutomationOp } from '../../shared/types.ts';
import type { AutomationProject } from './project.ts';

/** A name in words: "Task title", or what an earlier step gave. */
export function nameWords(name: string, graph: AutomationGraph): string {
  const known = FIELDS[name]?.label || TEXT_ONLY[name]?.label || COMMON[name] || WEBHOOK_FIELDS[name]?.label;
  if (known) return known;
  const step = name.endsWith('.output')
    ? graph.steps.find((s) => s.id === name.slice(0, -'.output'.length))
    : undefined;
  return step ? `What "${stepTitle(step)}" gave` : name;
}

export function Select({
  label,
  value,
  choices,
  onChange,
  hint,
  gone,
}: {
  label: string;
  value: string;
  choices: readonly Choice[];
  onChange: (v: string) => void;
  hint?: ReactNode;
  /** What a value that isn't there any more is called. */
  gone?: string;
}) {
  const id = useId();
  const all = choices.some((c) => c.value === value)
    ? choices
    : [{ value, label: value ? gone || value : 'Choose…' }, ...choices];
  return (
    <Field label={label} hint={hint} group={id}>
      <SelectControl aria-label={label} options={all} value={value} onChange={onChange} />
    </Field>
  );
}

/** A text for a step. Insert puts in the name of something: a field of the event, or an earlier step's answer. */
export function TextBox({
  label,
  value,
  onChange,
  graph,
  stepId,
  rows = 4,
  placeholder,
  hint,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  graph: AutomationGraph;
  stepId: string;
  rows?: number;
  placeholder?: string;
  hint?: ReactNode;
}) {
  const id = useId();
  const box = useRef<HTMLTextAreaElement>(null);
  const { texts, webhook } = namesFor(graph, stepId);
  const insert = (name: string) => {
    const el = box.current;
    const from = el?.selectionStart ?? value.length;
    const to = el?.selectionEnd ?? value.length;
    const put = `{{${name}}}`;
    onChange(value.slice(0, from) + put + value.slice(to));
    // (after the menu closed and gave the focus back to its button)
    setTimeout(() => {
      box.current?.focus();
      box.current?.setSelectionRange(from + put.length, from + put.length);
    }, 60);
  };
  return (
    <div className="field">
      <span className="flex items-center justify-between gap-2">
        <label htmlFor={id}>{label}</label>
        <Dropdown>
          <DropdownTrigger className={buttonClass('plain', 'tiny')} aria-label={`Insert into ${label}`}>
            <Icon name="brackets-curly" size={13} />
            Insert
          </DropdownTrigger>
          <DropdownContent align="end" className="max-h-80 overflow-y-auto">
            {texts.map((name) => (
              <DropdownItem key={name} onClick={() => insert(name)} title={`{{${name}}}`}>
                {nameWords(name, graph)}
              </DropdownItem>
            ))}
          </DropdownContent>
        </Dropdown>
      </span>
      <textarea
        id={id}
        ref={box}
        rows={rows}
        value={value}
        placeholder={placeholder}
        onChange={(e) => onChange(e.target.value)}
        className="min-h-0! resize-y"
      />
      {hint || webhook ? (
        <span className="hint">
          {hint}
          {hint && webhook ? ' ' : null}
          {webhook ? (
            <>
              For one part of what was sent, write its path: <code>{'{{webhook.body.issue.title}}'}</code>
            </>
          ) : null}
        </span>
      ) : null}
    </div>
  );
}

/** Tags by name, with commas between them. */
export function TagsBox({
  label,
  value,
  onChange,
}: {
  label: string;
  value: string[];
  onChange: (v: string[]) => void;
}) {
  // (its own text while you type: "a, " mustn't lose its comma. Tags changed elsewhere show instead of it)
  const [typed, setTyped] = useState('');
  const clean = (text: string) =>
    [
      ...new Set(
        text
          .split(',')
          .map((t) => t.trim())
          .filter(Boolean),
      ),
    ].slice(0, 20);
  const shown = clean(typed).join('\n') === value.join('\n') ? typed : value.join(', ');
  return (
    <Field label={label} hint="Separate several with commas.">
      <input
        value={shown}
        placeholder="None"
        onChange={(e) => (setTyped(e.target.value), onChange(clean(e.target.value)))}
      />
    </Field>
  );
}

/** A whole number; what is typed is kept inside its limits when you leave the box. */
export function NumberField({
  label,
  hint,
  min,
  max,
  value,
  onChange,
}: {
  label: string;
  hint?: string;
  min: number;
  max: number;
  value: number;
  onChange: (n: number) => void;
}) {
  const [text, setText] = useState(String(value));
  useEffect(() => setText(String(value)), [value]);
  const done = () => {
    const n = Math.min(max, Math.max(min, Math.round(Number(text))));
    if (text.trim() && Number.isFinite(n)) onChange(n);
    setText(String(text.trim() && Number.isFinite(n) ? n : value));
  };
  return (
    <Field label={label} hint={hint}>
      <input type="number" min={min} max={max} value={text} onChange={(e) => setText(e.target.value)} onBlur={done} />
    </Field>
  );
}

const PART = 'webhook.body.*';
const firstOp = (field: string): AutomationOp => opsFor(field)[0];

/** What has to be true: one line for each thing, joined by "all of these" or "any of these". */
export function ChecksEditor({
  value,
  onChange,
  graph,
  stepId,
  project,
  optional = false,
}: {
  value: AutomationChecks;
  onChange: (v: AutomationChecks) => void;
  graph: AutomationGraph;
  stepId: string;
  project: AutomationProject;
  /** On a trigger: no lines means every time. */
  optional?: boolean;
}) {
  const { fields, webhook } = namesFor(graph, stepId);
  const set = (i: number, c: AutomationClause) =>
    onChange({ ...value, clauses: value.clauses.map((x, n) => (n === i ? c : x)) });
  const choices: Choice[] = [
    ...fields.map((f) => ({ value: f, label: nameWords(f, graph) })),
    ...(webhook ? [{ value: PART, label: 'One part of what was sent' }] : []),
  ];
  const isPart = (f: string) => webhook && f.startsWith('webhook.body.');
  return (
    <div className="flex flex-col gap-3">
      {value.clauses.length > 1 ? (
        <Segmented
          label="How many of these have to be true"
          options={[
            { value: 'all', label: 'All of these' },
            { value: 'any', label: 'Any of these' },
          ]}
          value={value.join}
          onChange={(join) => onChange({ ...value, join })}
        />
      ) : null}
      {value.clauses.map((c, i) => (
        // (a line has no id of its own; the boxes in it are all driven by the value)
        <div key={i} className="check-line flex flex-col gap-2 rounded-ctl border border-line bg-panel-2/40 p-2.5">
          <div className="flex items-center gap-2">
            <SelectControl
              aria-label="What to check"
              className="flex-1"
              options={
                isPart(c.field) || choices.some((x) => x.value === c.field)
                  ? choices
                  : [
                      { value: c.field, label: c.field ? nameWords(c.field, graph) : 'Choose what to check' },
                      ...choices,
                    ]
              }
              value={isPart(c.field) ? PART : c.field}
              onChange={(f) => {
                const field = f === PART ? 'webhook.body.' : f;
                set(i, { field, op: firstOp(field), value: '' });
              }}
            />
            <IconButton
              type="button"
              variant="plain"
              aria-label="Remove this check"
              title="Remove"
              onClick={() => onChange({ ...value, clauses: value.clauses.filter((_, n) => n !== i) })}
            >
              <Icon name="x" size={14} />
            </IconButton>
          </div>
          {isPart(c.field) ? (
            <input
              aria-label="Which part"
              className="font-mono text-[12.5px]"
              placeholder="issue.title"
              value={c.field.slice('webhook.body.'.length)}
              onChange={(e) => {
                const field = `webhook.body.${e.target.value.trim()}`;
                set(i, { ...c, field, op: isWebhookPath(field) || c.op !== 'over' ? c.op : 'is' });
              }}
            />
          ) : null}
          {c.field ? (
            <div className="grid grid-cols-2 gap-2">
              <SelectControl
                aria-label="How to compare"
                options={opsFor(isPart(c.field) ? 'webhook.body.x' : c.field).map((o) => ({
                  value: o,
                  label: OP_NAMES[o],
                }))}
                value={c.op}
                onChange={(op) => set(i, { ...c, op: op as AutomationOp })}
              />
              {needsValue(c.op) ? (
                <ValueBox c={c} project={project} onChange={(v) => set(i, { ...c, value: v })} />
              ) : null}
            </div>
          ) : null}
        </div>
      ))}
      {value.clauses.length < 10 ? (
        <Button
          type="button"
          variant="ghost"
          size="small"
          className="self-start"
          onClick={() => {
            const field = fields[0] || '';
            onChange({
              ...value,
              clauses: [...value.clauses, { field, op: field ? firstOp(field) : 'is', value: '' }],
            });
          }}
        >
          <Icon name="plus" size={13} />
          {value.clauses.length || !optional ? 'Add a check' : 'Only if…'}
        </Button>
      ) : null}
    </div>
  );
}

function ValueBox({
  c,
  project,
  onChange,
}: {
  c: AutomationClause;
  project: AutomationProject;
  onChange: (v: string) => void;
}) {
  const info = fieldInfo(c.field);
  const value = c.value || '';
  const choices: Choice[] | null = info.options
    ? Object.entries(info.options).map(([v, label]) => ({ value: v, label }))
    : info.type === 'who'
      ? assigneeChoices(project.people, project.projectId).slice(1)
      : info.type === 'routine'
        ? project.routines.map((r) => ({ value: r.id, label: r.name }))
        : null;
  if (!choices)
    return (
      <input aria-label="Compared with" value={value} placeholder="…" onChange={(e) => onChange(e.target.value)} />
    );
  const known = choices.some((x) => x.value === value);
  return (
    <SelectControl
      aria-label="Compared with"
      options={known ? choices : [{ value, label: value ? 'Not here any more' : 'Choose…' }, ...choices]}
      value={value}
      onChange={onChange}
    />
  );
}
