// What automations can react to and read: the events, their fields, and how each field compares.
import type { AutomationEventType, AutomationOp, BoardPriority, BoardStatus } from '../types.ts';

export const STATUS_NAMES: Record<BoardStatus, string> = {
  todo: 'To do',
  in_progress: 'In progress',
  in_review: 'In review',
  blocked: 'Blocked',
  done: 'Done',
};
export const PRIORITY_NAMES: Record<BoardPriority, string> = {
  urgent: 'Urgent',
  high: 'High',
  normal: 'Normal',
  low: 'Low',
};
export const BOARD_STATUS_LIST = Object.keys(STATUS_NAMES) as BoardStatus[];
export const PRIORITY_LIST = Object.keys(PRIORITY_NAMES) as BoardPriority[];

/** What an event is about: which fields it carries. */
export type EventGroup = 'task' | 'post' | 'routine';

export const EVENTS: Record<AutomationEventType, { label: string; group: EventGroup }> = {
  task_added: { label: 'Task added', group: 'task' },
  task_moved: { label: 'Task moved', group: 'task' },
  task_tagged: { label: 'Task tagged', group: 'task' },
  task_assigned: { label: 'Task assigned', group: 'task' },
  post_posted: { label: 'Post went out', group: 'post' },
  post_failed: { label: 'Post failed', group: 'post' },
  post_rejected: { label: 'Draft rejected', group: 'post' },
  routine_finished: { label: 'Routine finished', group: 'routine' },
  routine_failed: { label: 'Routine failed', group: 'routine' },
};
export const EVENT_TYPES = Object.keys(EVENTS) as AutomationEventType[];
export const isEventType = (v: unknown): v is AutomationEventType => typeof v === 'string' && Object.hasOwn(EVENTS, v);

/**
 * How a field compares:
 * - text: words
 * - choice: one of `options`
 * - list: several words (tags)
 * - who: '', 'you', 'brain', 'agent:<id>' or 'team:<id>'
 * - routine: a routine's id
 */
export type FieldType = 'text' | 'choice' | 'list' | 'who' | 'routine';
export interface FieldInfo {
  label: string;
  type: FieldType;
  options?: Readonly<Record<string, string>>;
  /** Only these events carry it (left out: every event of its group). */
  only?: readonly AutomationEventType[];
}

const PLATFORMS = {
  x: 'X',
  x_dm: 'X message',
  reddit: 'Reddit',
  telegram: 'Telegram',
  slack: 'Slack',
  discord: 'Discord',
} as const;

export const FIELDS: Record<string, FieldInfo> = {
  'task.title': { label: 'Task title', type: 'text' },
  'task.description': { label: 'Task description', type: 'text' },
  'task.status': { label: 'Task column', type: 'choice', options: STATUS_NAMES },
  'task.from': { label: 'Column it came from', type: 'choice', options: STATUS_NAMES, only: ['task_moved'] },
  'task.priority': { label: 'Task priority', type: 'choice', options: PRIORITY_NAMES },
  'task.assignee': { label: 'Task is for', type: 'who' },
  'task.tags': { label: 'Task tags', type: 'list' },
  'task.newTags': { label: 'Tags just added', type: 'list', only: ['task_tagged'] },
  'task.by': { label: 'Who did it', type: 'who' },
  'post.text': { label: 'Post text', type: 'text' },
  'post.platform': { label: 'Where it goes', type: 'choice', options: PLATFORMS },
  'post.account': { label: 'Account', type: 'text' },
  'post.author': { label: 'Written by', type: 'text' },
  'post.reason': { label: 'What went wrong, or why', type: 'text', only: ['post_failed', 'post_rejected'] },
  'post.url': { label: 'Link to the post', type: 'text', only: ['post_posted'] },
  'routine.id': { label: 'Which routine', type: 'routine' },
  'routine.name': { label: 'Routine name', type: 'text' },
  'routine.output': { label: 'What the routine answered', type: 'text' },
  'routine.error': { label: 'What went wrong', type: 'text', only: ['routine_failed'] },
};

/** More names a text can use that no check compares: they only repeat another field in words. */
export const TEXT_ONLY: Record<string, { label: string; group: EventGroup }> = {
  'task.number': { label: 'Task number', group: 'task' },
  'task.assigneeName': { label: 'Who the task is for, by name', group: 'task' },
};

/** What every run can name in its texts. */
export const COMMON: Record<string, string> = {
  input: 'The words added with Run now, or set on the schedule',
  date: "Today's date",
  'automation.name': "This automation's name",
  'event.summary': 'What happened, in a few words',
};

/** What a webhook sends: its event, its whole text, or one field of it ('webhook.body.issue.title'). */
export const WEBHOOK_FIELDS: Record<string, FieldInfo> = {
  'webhook.name': { label: 'Webhook name', type: 'text' },
  'webhook.event': { label: 'Webhook event', type: 'text' },
  'webhook.body': { label: 'What was sent', type: 'text' },
};
const WEBHOOK_PATH = /^webhook\.body(\.[\w-]{1,60}){1,8}$/;
export const isWebhookPath = (name: string): boolean => WEBHOOK_PATH.test(name);
export const isWebhookName = (name: string): boolean => name.startsWith('webhook.');

/** The fields every one of these events carries. */
export function fieldsOf(events: readonly AutomationEventType[]): string[] {
  return Object.keys(FIELDS).filter(
    (name) =>
      events.length > 0 &&
      events.every(
        (e) => name.startsWith(`${EVENTS[e].group}.`) && (!FIELDS[name].only || FIELDS[name].only.includes(e)),
      ),
  );
}

export const OP_NAMES: Record<AutomationOp, string> = {
  is: 'is',
  is_not: "isn't",
  contains: 'contains',
  not_contains: "doesn't contain",
  starts_with: 'starts with',
  over: 'is over',
  under: 'is under',
  exists: 'has a value',
  empty: 'is empty',
};
const OPS_BY_TYPE: Record<FieldType, readonly AutomationOp[]> = {
  text: ['contains', 'not_contains', 'starts_with', 'is', 'is_not', 'exists', 'empty'],
  list: ['contains', 'not_contains', 'exists', 'empty'],
  choice: ['is', 'is_not'],
  who: ['is', 'is_not', 'exists', 'empty'],
  routine: ['is', 'is_not'],
};

/** A field by name: an event's, a webhook's, or an earlier step's output (always text). */
export const fieldInfo = (name: string): FieldInfo =>
  FIELDS[name] ||
  WEBHOOK_FIELDS[name] || {
    label: isWebhookPath(name)
      ? name.slice('webhook.body.'.length)
      : name.endsWith('.output')
        ? "An earlier step's answer"
        : name,
    type: 'text',
  };
/** How a field can be compared. A part of what a webhook sent may be a number, so it can be over or under one. */
export const opsFor = (name: string): readonly AutomationOp[] =>
  isWebhookPath(name) ? [...OPS_BY_TYPE.text, 'over', 'under'] : OPS_BY_TYPE[fieldInfo(name).type];
export const needsValue = (op: AutomationOp): boolean => op !== 'exists' && op !== 'empty';
