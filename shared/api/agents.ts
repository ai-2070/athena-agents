// The agents' routes (server/api/agents.ts): the list, making, changing, copying and deleting an agent, its
// knowledge, its workspace and its harness's / commands. Also answered under /api/p/<project> for a project
// that isn't open (an Overview pane's).
import { oc, type } from '@orpc/contract';
import { openapi } from '@orpc/openapi';
import { z } from 'zod';
import type { Effort } from '../effort.ts';
import { message } from './message.ts';
import type {
  Agent,
  AgentDetail,
  Autonomy,
  BrainBrief,
  Chat,
  ChatForkInfo,
  ChatSummary,
  EngineId,
  HarnessCommand,
  LoopInfo,
  QueuedMessage,
  UIStream,
} from '../types.ts';

// (Records, so a new engine, autonomy or effort can't be left out here)
export const ENGINES = {
  'claude-code': 'claude-code',
  eve: 'eve',
  hermes: 'hermes',
  codex: 'codex',
  pi: 'pi',
  omp: 'omp',
  openclaw: 'openclaw',
  opencode: 'opencode',
} as const satisfies Record<EngineId, EngineId>;
export const AUTONOMY = { ask: 'ask', auto: 'auto', full: 'full' } as const satisfies Record<Autonomy, Autonomy>;
export const EFFORT = {
  '': '',
  minimal: 'minimal',
  low: 'low',
  medium: 'medium',
  high: 'high',
  xhigh: 'xhigh',
  max: 'max',
} as const satisfies Record<Effort | '', Effort | ''>;

const words = (field: string) => z.string({ error: `${field} must be text.` }).optional();
const names = (field: string) => z.array(z.string(), { error: `${field} must be a list.` }).optional();

/** What can be set on an agent; every field can be left out. */
const agentFields = {
  name: words('name'),
  emoji: words('emoji'),
  color: words('color'),
  specialty: words('specialty'),
  description: words('description'),
  systemPrompt: words('systemPrompt'),
  engine: z
    .enum(ENGINES, { error: 'Choose an engine: claude-code, eve, hermes, codex, pi, omp, openclaw or opencode.' })
    .optional(),
  model: words('model'),
  provider: words('provider'),
  claudeAuth: words('claudeAuth'),
  hermesProfile: words('hermesProfile'),
  openclawAgent: words('openclawAgent'),
  autonomy: z.enum(AUTONOMY, { error: 'Choose how freely it works: ask, auto or full.' }).optional(),
  toolGroups: names('toolGroups'),
  mcpServers: names('mcpServers'),
  knowledge: z.object({ folders: z.array(z.string()) }, { error: 'knowledge must list its folders.' }).optional(),
  workspace: words('workspace'),
  temperature: z
    .union([z.number(), z.literal('')], { error: 'temperature must be a number, or empty for the default.' })
    .optional(),
  // (anything else is the model's default, as it always was)
  effort: z.enum(EFFORT).catch('').optional(),
  alwaysAllow: names('alwaysAllow'),
  skills: names('skills'),
  richAnswers: z.boolean({ error: 'richAnswers must be true or false.' }).optional(),
  vectorMemory: z.enum(['auto', 'off'], { error: 'vectorMemory is auto or off.' }).optional(),
  learnFromTasks: z.boolean({ error: 'learnFromTasks must be true or false.' }).optional(),
  pinned: z.boolean({ error: 'pinned must be true or false.' }).optional(),
};
/** A change to an agent's fields (also what hiring one from the library may set first). */
export const agentPatch = z.object(agentFields);
/** A change to an agent, as the page sends it. */
export type AgentPatch = z.input<typeof agentPatch>;

const oneAgent = z.object({ id: z.string() });
const oneChat = oneAgent.extend({ chatId: z.string() });
/** A message sent now ({ runId }), or put in the queue because the agent is working here ({ queued }). */
type Sent = { runId: string } | { queued: QueuedMessage };
const chatPath = '/agents/{id}/chats/{chatId}';
/** A place in a chat: an item's index, as the chat's items list it. */
const place = (field: string) =>
  z
    .number({ error: `${field} must be a place in the chat.` })
    .int({ error: `${field} must be a whole number.` })
    .min(0, {
      error: `${field} must be a place in the chat.`,
    });
/** The saved chat as the chat views get it: the other versions only counted (versions), not sent. */
type ChatShown = Omit<Chat, 'forks'> & {
  versions: ChatForkInfo[];
  queued: QueuedMessage[];
  loop: LoopInfo | null;
  goal: BrainBrief | null;
};

/** An agent's chats. */
const chats = {
  /** Sends a message and streams its run (the chat views, with the AI SDK). steer: sent while it works, it stops
   *  the run going now and goes next (its /queue messages still wait). edit: the place of your message this one
   *  changes; regenerate: the place of your message whose answer is asked for again (its own words go again). Either
   *  keeps the chat from there on as a version to go back to. */
  stream: oc
    .meta(openapi({ method: 'POST', path: `${chatPath}/stream` }))
    .input(
      oneChat.extend({
        ...message,
        steer: z.boolean({ error: 'steer must be true or false.' }).optional(),
        edit: place('edit').optional(),
        regenerate: place('regenerate').optional(),
      }),
    )
    .output(type<UIStream>()),
  /** Picks up the run going in the chat: the turn so far, then the rest. null when nothing runs. */
  reconnect: oc
    .meta(openapi({ method: 'GET', path: `${chatPath}/stream` }))
    .input(oneChat)
    .output(type<UIStream | null>()),
  list: oc
    .meta(openapi({ method: 'GET', path: '/agents/{id}/chats' }))
    .input(oneAgent)
    .output(type<ChatSummary[]>()),
  create: oc
    .meta(openapi({ method: 'POST', path: '/agents/{id}/chats' }))
    .input(oneAgent)
    .output(type<Chat>()),
  /** With where it has other versions, your /queue messages still waiting, and your /loop and /goal there. */
  get: oc
    .meta(openapi({ method: 'GET', path: chatPath }))
    .input(oneChat)
    .output(type<ChatShown>()),
  /** Shows another version of the chat from where it parts (at, kind: as versions lists them; version: from 0). */
  version: oc
    .meta(openapi({ method: 'PUT', path: `${chatPath}/versions` }))
    .input(
      oneChat.extend({
        at: place('at'),
        kind: z.enum(['edit', 'answer'], { error: 'kind is edit or answer.' }),
        version: z.number({ error: 'version must be a number.' }).int().min(0, { error: 'version starts at 0.' }),
      }),
    )
    .output(type<{ ok: true }>()),
  /** A new chat with this one's messages, to go on from there another way (upto: only the items before it). */
  fork: oc
    .meta(openapi({ method: 'POST', path: `${chatPath}/fork` }))
    .input(oneChat.extend({ upto: place('upto').optional() }))
    .output(type<Chat>()),
  remove: oc
    .meta(openapi({ method: 'DELETE', path: chatPath }))
    .input(oneChat)
    .output(type<{ ok: true }>()),
  /** A new title, or reset: the agent starts fresh from your next message. */
  change: oc
    .meta(openapi({ method: 'PUT', path: chatPath }))
    .input(
      oneChat.extend({
        title: z.string({ error: 'title must be text.' }).optional(),
        reset: z.boolean({ error: 'reset must be true or false.' }).optional(),
      }),
    )
    .output(type<Chat>()),
  /** Sends a message ("/queue …" waits until the agent is done here). */
  send: oc
    .meta(openapi({ method: 'POST', path: `${chatPath}/messages` }))
    .input(oneChat.extend(message))
    .output(type<Sent>()),
  /** /queue: a message that goes once the agent is done in this chat (now, if it isn't working). */
  queue: oc
    .meta(openapi({ method: 'POST', path: `${chatPath}/queue` }))
    .input(oneChat.extend(message))
    .output(type<Sent>()),
  /** A queued message taken back, its words changed (queued: null when it already went), or the order they go in. */
  unqueue: oc
    .meta(openapi({ method: 'DELETE', path: `${chatPath}/queue/{queueId}` }))
    .input(oneChat.extend({ queueId: z.string() }))
    .output(type<{ unqueued: QueuedMessage[] }>()),
  editQueued: oc
    .meta(openapi({ method: 'PUT', path: `${chatPath}/queue/{queueId}` }))
    .input(oneChat.extend({ queueId: z.string(), text: z.string({ error: 'Type the message.' }) }))
    .output(type<{ queued: QueuedMessage | null }>()),
  orderQueue: oc
    .meta(openapi({ method: 'POST', path: `${chatPath}/queue/order` }))
    .input(oneChat.extend({ ids: z.array(z.string(), { error: 'ids must be a list.' }) }))
    .output(type<{ queued: QueuedMessage[] }>()),
  /** /resend: your last message again. /resume: it carries on where its last turn was cut off. */
  resend: oc
    .meta(openapi({ method: 'POST', path: `${chatPath}/resend` }))
    .input(oneChat)
    .output(type<Sent>()),
  resume: oc
    .meta(openapi({ method: 'POST', path: `${chatPath}/resume` }))
    .input(oneChat)
    .output(type<{ resumed: true }>()),
  /** /loop: it keeps working on the words until you stop it ("off" ends it). */
  loop: oc
    .meta(openapi({ method: 'POST', path: `${chatPath}/loop` }))
    .input(oneChat.extend(message))
    .output(type<{ loop: LoopInfo | null }>()),
  stopLoop: oc
    .meta(openapi({ method: 'DELETE', path: `${chatPath}/loop` }))
    .input(oneChat)
    .output(type<{ ok: boolean }>()),
  /** /learn: it turns what it did (and the files) into a skill or a change to one. */
  learn: oc
    .meta(openapi({ method: 'POST', path: `${chatPath}/learn` }))
    .input(oneChat.extend(message))
    .output(type<Sent>()),
  /** /goal: what done looks like; the Brain follows it up. clearGoal drops it. */
  goal: oc
    .meta(openapi({ method: 'POST', path: `${chatPath}/goal` }))
    .input(oneChat.extend({ text: z.string({ error: 'Say what done looks like.' }) }))
    .output(type<{ goal: BrainBrief | null }>()),
  clearGoal: oc
    .meta(openapi({ method: 'DELETE', path: `${chatPath}/goal` }))
    .input(oneChat)
    .output(type<{ goal: BrainBrief | null }>()),
  /** How full its memory of this chat is. */
  memory: oc
    .meta(openapi({ method: 'GET', path: `${chatPath}/memory` }))
    .input(oneChat)
    .output(type<{ tokens: number; window: number; percent: number; estimated: boolean }>()),
  /** Stops its run: your /queue messages come back to you, and a loop ends. */
  stop: oc
    .meta(openapi({ method: 'POST', path: `${chatPath}/stop` }))
    .input(oneChat)
    .output(type<{ ok: true; unqueued: QueuedMessage[] }>()),
};

export const agents = {
  list: oc.meta(openapi({ method: 'GET', path: '/agents' })).output(type<Agent[]>()),
  /** A new agent; what isn't given comes from Settings › Defaults. source: where it came from (a library hire, a preset…). */
  create: oc
    .meta(openapi({ method: 'POST', path: '/agents' }))
    .input(
      z.object({
        ...agentFields,
        source: z
          .object(
            {
              type: z.string(),
              slug: z.string().optional(),
              division: z.string().optional(),
              preset: z.string().optional(),
              profile: z.string().optional(),
            },
            { error: 'source must say where the agent came from.' },
          )
          .optional(),
      }),
    )
    .output(type<Agent>()),
  get: oc
    .meta(openapi({ method: 'GET', path: '/agents/{id}' }))
    .input(oneAgent)
    .output(type<AgentDetail>()),
  /** Changing its engine ends its sessions with the old one. */
  change: oc
    .meta(openapi({ method: 'PUT', path: '/agents/{id}' }))
    .input(oneAgent.extend(agentFields))
    .output(type<Agent>()),
  /** Deletes it, and takes it off every team. */
  remove: oc
    .meta(openapi({ method: 'DELETE', path: '/agents/{id}' }))
    .input(oneAgent)
    .output(type<{ ok: true }>()),
  duplicate: oc
    .meta(openapi({ method: 'POST', path: '/agents/{id}/duplicate' }))
    .input(oneAgent)
    .output(type<Agent>()),
  /** A picture (PNG, JPG, WebP, GIF) shown instead of its emoji. data: a data: URL. The file itself is sent by
   *  server/index.ts (GET …/picture). */
  setPicture: oc
    .meta(openapi({ method: 'POST', path: '/agents/{id}/picture' }))
    .input(
      oneAgent.extend({
        name: z.string({ error: 'Pick a picture.' }),
        data: z.string({ error: "Couldn't read that file." }),
      }),
    )
    .output(type<Agent>()),
  /** Back to the emoji. */
  removePicture: oc
    .meta(openapi({ method: 'DELETE', path: '/agents/{id}/picture' }))
    .input(oneAgent)
    .output(type<Agent>()),
  /** Writes it to ~/.claude/agents, so any Claude Code session can use it. */
  exportClaude: oc
    .meta(openapi({ method: 'POST', path: '/agents/{id}/export-claude' }))
    .input(oneAgent)
    .output(type<{ file: string }>()),
  /** Opens its workspace folder in VS Code (app: 'vscode', which says how it went) or the file manager. */
  openWorkspace: oc
    .meta(openapi({ method: 'POST', path: '/agents/{id}/open-workspace' }))
    .input(oneAgent.extend({ app: z.string().optional() }))
    .output(type<{ message?: string; ok?: true }>()),
  /** Its harness's own / commands (a Claude Code agent's), for the / menu. */
  commands: oc
    .meta(openapi({ method: 'GET', path: '/agents/{id}/commands' }))
    .input(oneAgent)
    .output(type<HarnessCommand[]>()),
  chats,
  /** What it knows: a file you write or add (name, content), a page saved from a link (url), or a linked folder. */
  knowledge: {
    add: oc
      .meta(openapi({ method: 'POST', path: '/agents/{id}/knowledge' }))
      .input(
        oneAgent.extend({
          folder: z.string().optional(),
          url: z.string().optional(),
          name: z.string().optional(),
          content: z.string().optional(),
        }),
      )
      .output(type<{ ok?: true; file?: string }>()),
    /** Unlinks a folder, or removes a file by its label (?folder= or ?label=, as the old route read them). */
    remove: oc
      .meta(openapi({ method: 'DELETE', path: '/agents/{id}/knowledge', inputStructure: 'detailed' }))
      .input(
        z.object({
          params: oneAgent,
          query: z.object({ folder: z.string().optional(), label: z.string().optional() }),
        }),
      )
      .output(type<{ ok: true }>()),
  },
};
