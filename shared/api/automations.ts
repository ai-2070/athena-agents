// Automations (server/api/automations.ts): what starts them, what they check and what they do. The shape of the steps
// is checked here; shared/automations/validate.ts checks that they make sense together.
import { oc, type } from '@orpc/contract';
import { openapi } from '@orpc/openapi';
import { z } from 'zod';
import { schedule } from './schedule.ts';
import { BOARD_PRIORITIES, BOARD_STATUSES } from './taskboard.ts';
import { EVENT_TYPES } from '../automations/events.ts';
import type { AutomationTest } from '../automations/replay.ts';
import type {
  Automation,
  AutomationEvent,
  AutomationEventType,
  AutomationGraph,
  AutomationListing,
  AutomationRun,
  AutomationRunListing,
} from '../types.ts';

const TEXT = 20_000;
const text = (max = TEXT) => z.string({ error: 'This must be text.' }).max(max, { error: 'This text is too long.' });
const base = { id: text(40), label: text(80).optional() };
const who = z.string().regex(/^(|you|brain|(?:agent|team):[\w.-]{1,100})$/, {
  error: 'Choose no one, you, the Brain, an agent or a team.',
});
const tags = z.array(text(60)).max(20);
const status = z.enum(BOARD_STATUSES);
const priority = z.enum(BOARD_PRIORITIES);

const checks = z.strictObject({
  join: z.enum(['all', 'any']).default('all'),
  clauses: z
    .array(
      z.strictObject({
        field: text(600),
        op: z.enum(['is', 'is_not', 'contains', 'not_contains', 'starts_with', 'over', 'under', 'exists', 'empty']),
        value: text(2000).optional(),
      }),
    )
    .max(10, { error: 'A step checks at most 10 things.' })
    .default([]),
});
const noChecks = () => ({ join: 'all' as const, clauses: [] });

const step = z.discriminatedUnion(
  'kind',
  [
    z.strictObject({
      ...base,
      kind: z.literal('trigger.event'),
      config: z.strictObject({
        events: z.array(z.enum(EVENT_TYPES as [AutomationEventType, ...AutomationEventType[]])).max(EVENT_TYPES.length),
        only: checks.default(noChecks),
      }),
    }),
    z.strictObject({ ...base, kind: z.literal('trigger.schedule'), config: z.strictObject({ schedule }) }),
    z.strictObject({
      ...base,
      kind: z.literal('trigger.webhook'),
      config: z.strictObject({ only: checks.default(noChecks) }),
    }),
    z.strictObject({ ...base, kind: z.literal('trigger.manual'), config: z.strictObject({}) }),
    z.strictObject({ ...base, kind: z.literal('condition.values'), config: checks }),
    z.strictObject({
      ...base,
      kind: z.literal('condition.tasks'),
      config: z.strictObject({
        has: z.boolean(),
        atLeast: z.int().min(1).max(1000).default(1),
        statuses: z.array(status).max(5).default([]),
        assignee: who.default(''),
        tag: text(60).default(''),
        from: z.enum(['anywhere', 'this_automation']).default('anywhere'),
      }),
    }),
    z.strictObject({
      ...base,
      kind: z.literal('condition.ask'),
      config: z.strictObject({ agentId: text(100), question: text() }),
    }),
    z.strictObject({
      ...base,
      kind: z.literal('action.create_task'),
      config: z.strictObject({
        title: text(500),
        description: text().default(''),
        status: status.default('todo'),
        priority: priority.default('normal'),
        assignee: who.default(''),
        tags: tags.default([]),
        onlyOneOpen: z.boolean().default(true),
      }),
    }),
    z.strictObject({
      ...base,
      kind: z.literal('action.change_task'),
      config: z.strictObject({
        task: text(40).default('trigger'),
        status: status.optional(),
        priority: priority.optional(),
        assignee: who.optional(),
        addTags: tags.default([]),
        removeTags: tags.default([]),
        comment: text().default(''),
      }),
    }),
    z.strictObject({
      ...base,
      kind: z.literal('action.ask'),
      config: z.strictObject({
        who: z.string().regex(/^(|(?:agent|team):[\w.-]{1,100})$/, { error: 'Choose an agent or a team.' }),
        instruction: text(),
      }),
    }),
    z.strictObject({
      ...base,
      kind: z.literal('action.routine'),
      config: z.strictObject({ routineId: text(100), input: text().default('') }),
    }),
    z.strictObject({ ...base, kind: z.literal('action.approval'), config: z.strictObject({ message: text() }) }),
    z.strictObject({
      ...base,
      kind: z.literal('action.draft'),
      config: z.strictObject({
        platform: z.enum(['x', 'telegram', 'slack', 'discord']),
        account: text(60).default(''),
        text: text(),
      }),
    }),
    z.strictObject({ ...base, kind: z.literal('action.notify'), config: z.strictObject({ text: text() }) }),
  ],
  { error: 'There is no step of that kind.' },
);

/** An automation's steps. Settings left out get their usual value. */
export const automationGraph = z.strictObject({
  schema: z.literal(1).default(1),
  steps: z.array(step).min(1, { error: 'An automation needs a trigger.' }).max(30, { error: 'At most 30 steps.' }),
  edges: z
    .array(z.strictObject({ from: text(40), to: text(40), branch: z.enum(['yes', 'no']).optional() }))
    .max(60)
    .default([]),
}) satisfies z.ZodType<AutomationGraph>;

const one = z.object({ id: z.string() });
const fields = {
  name: text(120).optional(),
  description: text(500).optional(),
  graph: automationGraph.optional(),
  enabled: z.boolean({ error: 'enabled must be true or false.' }).optional(),
  cooldownMinutes: z.number({ error: 'Write how many minutes to wait.' }).optional(),
  perDay: z.number({ error: 'Write how many times a day at most.' }).optional(),
};

export const automations = {
  /** Every automation, with its latest run and what still needs a look. */
  list: oc.meta(openapi({ method: 'GET', path: '/automations' })).output(type<AutomationListing[]>()),
  /** A new one: off, starting on nothing yet, unless it says. */
  create: oc
    .meta(openapi({ method: 'POST', path: '/automations' }))
    .input(z.object(fields))
    .output(type<Automation>()),
  get: oc
    .meta(openapi({ method: 'GET', path: '/automations/{id}' }))
    .input(one)
    .output(type<Automation>()),
  change: oc
    .meta(openapi({ method: 'PUT', path: '/automations/{id}' }))
    .input(one.extend(fields))
    .output(type<Automation>()),
  /** Stops its runs and deletes it. */
  remove: oc
    .meta(openapi({ method: 'DELETE', path: '/automations/{id}' }))
    .input(one)
    .output(type<{ ok: true }>()),
  /** Runs it now; input: words for this run; eventId: what happened, for one that starts when something happens. */
  run: oc
    .meta(openapi({ method: 'POST', path: '/automations/{id}/run' }))
    .input(one.extend({ input: text().optional(), eventId: z.string().optional() }))
    .output(type<AutomationRun>()),
  /** What it would do, without doing it. id: the saved one; graph: these steps instead of the saved ones. On one thing
   *  that happened (eventId), or on all of the log. */
  test: oc
    .meta(openapi({ method: 'POST', path: '/automation-test' }))
    .input(
      z.object({
        id: z.string().optional(),
        name: fields.name,
        graph: fields.graph,
        cooldownMinutes: fields.cooldownMinutes,
        perDay: fields.perDay,
        eventId: z.string().optional(),
        input: text().optional(),
      }),
    )
    .output(type<AutomationTest>()),
  /** What happened lately in the project, newest first: to run or test one on. automationId: also what its webhooks
   *  sent, while they keep it. */
  events: oc
    .meta(openapi({ method: 'GET', path: '/automation-events' }))
    .input(z.object({ automationId: z.string().optional() }))
    .output(type<AutomationEvent[]>()),
  runs: {
    /** The latest runs, without their steps; automationId: only that one's. */
    list: oc
      .meta(openapi({ method: 'GET', path: '/automation-runs' }))
      .input(z.object({ automationId: z.string().optional() }))
      .output(type<AutomationRunListing[]>()),
    get: oc
      .meta(openapi({ method: 'GET', path: '/automation-runs/{id}' }))
      .input(one)
      .output(type<AutomationRun>()),
    stop: oc
      .meta(openapi({ method: 'POST', path: '/automation-runs/{id}/stop' }))
      .input(one)
      .output(type<{ ok: boolean }>()),
  },
};
