// What a step's card says: a title from its label or its settings, and a line that sums up the settings.
import { EVENTS, OP_NAMES, PRIORITY_NAMES, STATUS_NAMES, fieldInfo, needsValue } from './events.ts';
import { ADDABLE, isCondition, isTrigger, triggerOf } from './graph.ts';
import type { StepKind } from './graph.ts';
import { scheduleSummary } from '../routines.ts';
import type { AutomationChecks, AutomationClause, AutomationGraph, AutomationStep } from '../types.ts';

/** Names by what a step stores: 'agent:<id>', 'team:<id>' and 'routine:<id>'. */
export type Names = ReadonlyMap<string, string>;

export function whoName(ref: string, names: Names): string {
  if (!ref) return 'No one';
  if (ref === 'you') return 'You';
  if (ref === 'brain') return 'The Brain';
  return names.get(ref) || (ref.startsWith('team:') ? 'A former team' : 'A former agent');
}

export function clauseWords(c: AutomationClause, names: Names = new Map()): string {
  if (!c.field) return 'Choose what to check';
  const info = fieldInfo(c.field);
  const value = c.value || '';
  const shown =
    info.type === 'who'
      ? whoName(value, names)
      : info.type === 'routine'
        ? names.get(`routine:${value}`) || 'a former routine'
        : (info.options?.[value] ?? value);
  return `${info.label} ${OP_NAMES[c.op]}${needsValue(c.op) ? ` ${shown || '…'}` : ''}`;
}
export const checksWords = (c: AutomationChecks, names?: Names): string =>
  c.clauses.map((x) => clauseWords(x, names)).join(c.join === 'all' ? ' and ' : ' or ');

const list = (words: string[]): string =>
  words.length > 2 ? `${words[0]} and ${words.length - 1} more` : words.join(' or ');
const oneOf = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

export function stepTitle(s: AutomationStep): string {
  if (s.label?.trim()) return s.label.trim();
  switch (s.kind) {
    case 'trigger.event':
      return s.config.events.length ? list(s.config.events.map((e) => EVENTS[e].label)) : 'When something happens';
    case 'trigger.schedule':
      return scheduleSummary(s.config.schedule);
    case 'trigger.webhook':
      return 'A webhook arrives';
    case 'trigger.manual':
      return 'When I run it';
    case 'condition.tasks':
      return s.config.has ? 'Tasks on the board?' : 'No tasks on the board?';
    default:
      return ADDABLE[s.kind].label;
  }
}

export function stepSubtitle(s: AutomationStep, names: Names = new Map()): string {
  switch (s.kind) {
    case 'trigger.event':
    case 'trigger.webhook':
      return s.config.only.clauses.length ? `Only if ${checksWords(s.config.only, names)}` : 'Every time';
    case 'trigger.schedule':
      return s.config.schedule.input || 'On its own';
    case 'trigger.manual':
      return 'Only with Run now';
    case 'condition.values':
      return checksWords(s.config, names) || 'Choose what to check';
    case 'condition.tasks': {
      const c = s.config;
      return [
        c.statuses.length ? list(c.statuses.map((x) => STATUS_NAMES[x])) : 'Not done yet',
        ...(c.assignee ? [`for ${whoName(c.assignee, names)}`] : []),
        ...(c.tag ? [`tagged ${c.tag}`] : []),
        ...(c.has && c.atLeast > 1 ? [`${c.atLeast} or more`] : []),
        c.from === 'this_automation' ? 'made by this automation' : 'from anyone',
      ].join(' · ');
    }
    case 'condition.ask':
      return s.config.agentId
        ? `${whoName(`agent:${s.config.agentId}`, names)}: ${s.config.question || '…'}`
        : 'Choose the agent';
    case 'action.create_task':
      return [
        s.config.title,
        whoName(s.config.assignee, names),
        ...(s.config.status === 'todo' ? [] : [STATUS_NAMES[s.config.status]]),
        ...(s.config.priority === 'normal' ? [] : [PRIORITY_NAMES[s.config.priority]]),
      ].join(' · ');
    case 'action.change_task': {
      const c = s.config;
      const what = [
        ...(c.status ? [`to ${STATUS_NAMES[c.status]}`] : []),
        ...(c.priority ? [`${PRIORITY_NAMES[c.priority]} priority`] : []),
        ...(c.assignee === undefined ? [] : [`for ${whoName(c.assignee, names)}`]),
        ...(c.addTags.length ? [`tag ${c.addTags.join(', ')}`] : []),
        ...(c.removeTags.length ? [`untag ${c.removeTags.join(', ')}`] : []),
        ...(c.comment.trim() ? ['comment'] : []),
      ];
      return what.join(' · ') || 'Choose what changes';
    }
    case 'action.ask':
      return s.config.who ? `${whoName(s.config.who, names)}: ${s.config.instruction || '…'}` : 'Choose who to ask';
    case 'action.routine':
      return s.config.routineId
        ? names.get(`routine:${s.config.routineId}`) || 'A former routine'
        : 'Choose the routine';
    case 'action.approval':
      return s.config.message || 'You read it and let it go on';
    case 'action.draft':
      return s.config.text || 'Write the post';
    case 'action.notify':
      return s.config.text || 'Write the message';
  }
}

/** The step's icon, by the name web/icons.ts draws. */
export const STEP_ICON: Record<StepKind, string> = {
  'trigger.event': 'zap',
  'trigger.schedule': 'clock',
  'trigger.webhook': 'webhook',
  'trigger.manual': 'play',
  'condition.values': 'git-branch',
  'condition.tasks': 'kanban',
  'condition.ask': 'message-circle',
  'action.create_task': 'plus',
  'action.change_task': 'pencil',
  'action.ask': 'bot',
  'action.routine': 'repeat',
  'action.approval': 'check',
  'action.draft': 'send',
  'action.notify': 'bell',
};

/** An automation in one line, for lists and the Brain: "Task moved → Ask an agent or team". */
export function graphSummary(g: AutomationGraph): string {
  const t = triggerOf(g);
  const actions = g.steps.filter((s) => !isTrigger(s) && !isCondition(s)).map(stepTitle);
  const questions = g.steps.filter(isCondition).length;
  return [
    t ? stepTitle(t) : 'No trigger',
    ...(questions ? [oneOf(questions, 'question')] : []),
    actions.length
      ? actions.length > 2
        ? `${actions[0]} and ${actions.length - 1} more`
        : actions.join(', ')
      : 'Nothing yet',
  ].join(' → ');
}
