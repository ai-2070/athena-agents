// Ready-made automations to start from. Each opens in the builder unsaved and off; who does the work is left for you
// to choose (the builder marks those steps).
import { noChecks } from './graph.ts';
import type {
  AutomationChecks,
  AutomationEdge,
  AutomationEventType,
  AutomationGraph,
  AutomationStep,
  AutomationTrigger,
} from '../types.ts';

export interface Recipe {
  id: string;
  name: string;
  description: string;
  /** What to do before it can run. */
  setup?: string;
  graph: AutomationGraph;
}

const checks = (...clauses: AutomationChecks['clauses']): AutomationChecks => ({ join: 'all', clauses });
const when = (events: AutomationEventType[], only: AutomationChecks = noChecks()): AutomationTrigger => ({
  id: 'trigger',
  kind: 'trigger.event',
  config: { events, only },
});
/** 'a>b' or 'a>b:yes' */
const edge = (line: string): AutomationEdge => {
  const [path, branch] = line.split(':');
  const [from, to] = path.split('>');
  return { from, to, ...(branch === 'yes' || branch === 'no' ? { branch } : {}) };
};
const graph = (steps: AutomationStep[], ...edges: string[]): AutomationGraph => ({
  schema: 1,
  steps,
  edges: edges.map(edge),
});
const task = { status: 'todo', priority: 'normal', assignee: '', tags: [] as string[], onlyOneOpen: true } as const;
const change = { task: 'trigger', addTags: [], removeTags: [], comment: '' };

export const RECIPES: readonly Recipe[] = [
  {
    id: 'review',
    name: 'Review finished tasks',
    description: 'When a task moves to In review, an agent reads the work. If it needs changes, it goes back with why.',
    setup: 'Choose who reviews.',
    graph: graph(
      [
        when(['task_moved'], checks({ field: 'task.status', op: 'is', value: 'in_review' })),
        {
          id: 'ask',
          kind: 'action.ask',
          config: {
            who: '',
            instruction:
              'Review the work on this task: {{task.title}}\n\n{{task.description}}\n\nStart your answer with APPROVED or CHANGES, then say why in a few lines.',
          },
        },
        {
          id: 'check',
          kind: 'condition.values',
          label: 'Approved?',
          config: checks({ field: 'ask.output', op: 'starts_with', value: 'APPROVED' }),
        },
        { id: 'notify', kind: 'action.notify', config: { text: '{{task.title}} passed its review.' } },
        {
          id: 'change',
          kind: 'action.change_task',
          label: 'Send it back',
          config: { ...change, status: 'todo', comment: '{{ask.output}}' },
        },
      ],
      'trigger>ask',
      'ask>check',
      'check>notify:yes',
      'check>change:no',
    ),
  },
  {
    id: 'routine-failed',
    name: 'Make a task when a routine fails',
    description: 'A failed routine becomes a task with what went wrong. Not again while that task is open.',
    graph: graph(
      [
        when(['routine_failed']),
        {
          id: 'new_task',
          kind: 'action.create_task',
          config: {
            ...task,
            title: 'Fix the routine {{routine.name}}',
            description: 'It failed on {{date}}:\n\n{{routine.error}}',
            priority: 'high',
            assignee: 'you',
          },
        },
      ],
      'trigger>new_task',
    ),
  },
  {
    id: 'blocked',
    name: 'Get help with blocked tasks',
    description: 'When a task gets blocked, an agent suggests how to go on, as a comment on the task.',
    setup: 'Choose who helps.',
    graph: graph(
      [
        when(['task_moved'], checks({ field: 'task.status', op: 'is', value: 'blocked' })),
        {
          id: 'ask',
          kind: 'action.ask',
          config: {
            who: '',
            instruction:
              'This task is blocked: {{task.title}}\n\n{{task.description}}\n\nFind out why and suggest the shortest way to go on.',
          },
        },
        {
          id: 'change',
          kind: 'action.change_task',
          label: 'Comment',
          config: { ...change, comment: '{{ask.output}}' },
        },
      ],
      'trigger>ask',
      'ask>change',
    ),
  },
  {
    id: 'github-issue',
    name: 'Triage new GitHub issues',
    description: 'A new issue is read by an agent, and becomes a task with what it found out.',
    setup: 'Choose who triages, save it, then add a GitHub webhook for issues on its first step.',
    graph: graph(
      [
        {
          id: 'trigger',
          kind: 'trigger.webhook',
          config: {
            only: checks(
              { field: 'webhook.event', op: 'is', value: 'issues' },
              { field: 'webhook.body.action', op: 'is', value: 'opened' },
            ),
          },
        },
        {
          id: 'ask',
          kind: 'action.ask',
          config: {
            who: '',
            instruction:
              'Triage this new GitHub issue: {{webhook.body.issue.title}}\n\n{{webhook.body.issue.body}}\n\nSay whether it is a bug, a wish or a question, how urgent it is, and what to do next.',
          },
        },
        {
          id: 'new_task',
          kind: 'action.create_task',
          config: {
            ...task,
            title: 'Issue: {{webhook.body.issue.title}}',
            description: '{{ask.output}}\n\n{{webhook.body.issue.html_url}}',
            tags: ['GitHub'],
          },
        },
      ],
      'trigger>ask',
      'ask>new_task',
    ),
  },
  {
    id: 'draft-rejected',
    name: 'Rewrite rejected drafts',
    description: 'When you reject a draft, an agent writes it again with your reason in mind. It waits in the Outbox.',
    setup: 'Choose who writes.',
    graph: graph(
      [
        when(['post_rejected'], checks({ field: 'post.reason', op: 'exists' })),
        {
          id: 'ask',
          kind: 'action.ask',
          config: {
            who: '',
            instruction:
              'I rejected this draft for {{post.platform}}:\n\n{{post.text}}\n\nMy reason: {{post.reason}}\n\nWrite it again with that in mind and put the new draft in the Outbox.',
          },
        },
      ],
      'trigger>ask',
    ),
  },
  {
    id: 'post-failed',
    name: "Tell me when a post doesn't go out",
    description: 'A post that failed becomes an urgent task for you, with the reason.',
    graph: graph(
      [
        when(['post_failed']),
        {
          id: 'new_task',
          kind: 'action.create_task',
          config: {
            ...task,
            title: 'A post for {{post.platform}} failed',
            description: '{{post.reason}}\n\n{{post.text}}',
            priority: 'urgent',
            assignee: 'you',
          },
        },
      ],
      'trigger>new_task',
    ),
  },
  {
    id: 'bug-tag',
    name: 'Hand bugs to the right agent',
    description: 'A task tagged Bug gets high priority and goes to the agent who fixes them.',
    setup: 'Choose who fixes bugs: until then it only sets the priority.',
    graph: graph(
      [
        when(['task_added', 'task_tagged'], checks({ field: 'task.tags', op: 'contains', value: 'Bug' })),
        { id: 'change', kind: 'action.change_task', config: { ...change, priority: 'high' } },
      ],
      'trigger>change',
    ),
  },
  {
    id: 'announce',
    name: 'Announce what is done',
    description:
      'When a task tagged Announce is done, an agent writes a post. You read it before it goes to the Outbox.',
    setup: 'Choose who writes, and where the post goes.',
    graph: graph(
      [
        when(
          ['task_moved'],
          checks(
            { field: 'task.status', op: 'is', value: 'done' },
            { field: 'task.tags', op: 'contains', value: 'Announce' },
          ),
        ),
        {
          id: 'ask',
          kind: 'action.ask',
          config: {
            who: '',
            instruction:
              'We finished this: {{task.title}}\n\n{{task.description}}\n\nWrite a short post about it. Answer with the text of the post and nothing else.',
          },
        },
        { id: 'approval', kind: 'action.approval', config: { message: '{{ask.output}}' } },
        { id: 'draft', kind: 'action.draft', config: { platform: 'x', account: '', text: '{{approval.output}}' } },
      ],
      'trigger>ask',
      'ask>approval',
      'approval>draft',
    ),
  },
  {
    id: 'morning-blocked',
    name: 'Morning check for blocked tasks',
    description: 'On weekdays at 9, look at the board. If something is blocked, tell me.',
    graph: graph(
      [
        {
          id: 'trigger',
          kind: 'trigger.schedule',
          config: { schedule: { type: 'daily', times: ['09:00'], days: [1, 2, 3, 4, 5] } },
        },
        {
          id: 'board',
          kind: 'condition.tasks',
          label: 'Anything blocked?',
          config: { has: true, atLeast: 1, statuses: ['blocked'], assignee: '', tag: '', from: 'anywhere' },
        },
        {
          id: 'notify',
          kind: 'action.notify',
          config: { text: 'Some tasks are blocked. Have a look at the board.' },
        },
      ],
      'trigger>board',
      'board>notify:yes',
    ),
  },
];
export const recipeById = (id: string | undefined): Recipe | undefined => RECIPES.find((r) => r.id === id);
