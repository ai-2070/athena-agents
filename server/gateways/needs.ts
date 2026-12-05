// What needs you, over the gateways: permission requests and agents' questions go to the gateway chat the work came
// from (its own conversation, or where /resume took it), else to the gateway's home chat, each with a short code to
// decide with (/allow, /always, /deny, /answer). Only gateways with "Send what needs you" on send any, and only people
// on a gateway's user list can decide (commands.ts checks).
import crypto from 'node:crypto';
import { chats, listProjects, withProject } from '../store.ts';
import { dataPath, readJSON, writeJSON } from '../util.ts';
import { decide, listApprovals } from '../approvals.ts';
import { answerQuestion, dismissQuestion, waitingQuestions } from '../questions.ts';
import { readExecution } from '../execution.ts';
import { privateTeamRecord } from '../private-conversations.ts';
import { BRAIN_ID } from '../brainmcp.ts';
import { commandPrefix, instances, listChats, sessionOf } from './store.ts';
import type { AgentQuestion, Approval, Chat, GatewayInstance } from '../../shared/types.ts';

/** A gateway chat to send to. */
export interface Route {
  instanceId: string;
  chatKey: string;
}

/** One thing that waits for you. */
export interface NeedItem {
  /** a:<approval id> or q:<project id>:<question id> */
  key: string;
  kind: 'approval' | 'question';
  id: string;
  projectId: string;
  title: string;
  approval?: Approval;
  question?: AgentQuestion;
  routes: Route[];
}

/** What a gateway sent, by item key: the code it gave and the chats it went to. */
interface Sent {
  code: string;
  kind: NeedItem['kind'];
  id: string;
  projectId: string;
  title: string;
  chats: string[];
}

const MAX_DETAIL = 1500;
const clip = (text: string, max: number) => (text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text);

const sentFile = (instanceId: string) => dataPath('gateway-runtime', instanceId, 'needs.json');
export const readSent = (instanceId: string): Record<string, Sent> =>
  readJSON<Record<string, Sent>>(sentFile(instanceId), {});
const writeSent = (instanceId: string, sent: Record<string, Sent>) => writeJSON(sentFile(instanceId), sent);

/** Gateways that send what needs you. */
const sending = (): GatewayInstance[] => instances.list().filter((i) => i.enabled && i.needsYou);

// ---------- where each one goes ----------
/** The gateway chats talking in this agent chat (or the conversation it is part of). */
function chatsTalkingIn(projectId: string, chat: Chat): Route[] {
  const out: Route[] = [];
  for (const i of sending().filter((x) => x.projectId === projectId))
    for (const c of listChats(i.id)) {
      const s = sessionOf(c);
      const t = i.target;
      const match =
        // (its own conversation: the agent's private chat, the Brain's engine chat for it, the private team's members)
        (s.kind === 'private' && chat.conversationId === s.conversationId) ||
        (s.kind === 'chat' && t.kind === 'agent' && t.id === chat.agentId && s.chatId === chat.id) ||
        (s.kind === 'app' && t.kind === 'brain' && chat.agentId === BRAIN_ID && !chat.conversationId) ||
        (s.kind === 'app' && t.kind === 'team' && chat.teamId === t.id);
      if (match) out.push({ instanceId: i.id, chatKey: c.key });
    }
  return out;
}

/** The gateway chats talking with a team (a private copy is a gateway chat's own conversation). */
function chatsTalkingInTeam(projectId: string, teamId: string): Route[] {
  const record = privateTeamRecord(teamId);
  const out: Route[] = [];
  for (const i of sending().filter((x) => x.projectId === projectId))
    for (const c of listChats(i.id)) {
      const s = sessionOf(c);
      if (
        (record && s.kind === 'private' && s.conversationId === record.conversationId) ||
        (!record && s.kind === 'app' && i.target.kind === 'team' && i.target.id === teamId)
      )
        out.push({ instanceId: i.id, chatKey: c.key });
    }
  return out;
}

/** Where the work came from: the chat of the run (or of the run that started it), else the team. */
function origin(
  projectId: string,
  from: { runId?: unknown; agentId?: string | null; chatId?: string | null; teamId?: string | null },
): Route[] {
  const project = listProjects().find((p) => p.id === projectId);
  if (!project) return [];
  return withProject(project, () => {
    const places: { agentId: string; chatId: string }[] = [];
    const run =
      typeof from.runId === 'string'
        ? readExecution().runs.find((r) => r.id === from.runId && r.projectId === projectId)
        : null;
    if (run)
      places.push({ agentId: run.agentId, chatId: run.chatId }, { agentId: run.ownerAgentId, chatId: run.ownerChatId });
    if (from.agentId && from.chatId) places.push({ agentId: from.agentId, chatId: from.chatId });
    for (const p of places) {
      const chat = chats.get(p.agentId, p.chatId);
      const found = chat ? chatsTalkingIn(projectId, chat) : [];
      if (found.length) return found;
    }
    return from.teamId ? chatsTalkingInTeam(projectId, from.teamId) : [];
  });
}

/** Its own chats, else the home chats of the project's gateways. */
function routesOf(projectId: string, own: Route[]): Route[] {
  if (own.length) return own;
  return sending()
    .filter((i) => i.projectId === projectId && i.homeChat && listChats(i.id).some((c) => c.key === i.homeChat))
    .map((i) => ({ instanceId: i.id, chatKey: i.homeChat! }));
}

/** Everything that waits for you in the projects of gateways that send it, with where each goes (maybe nowhere). */
export function collectNeeds(): NeedItem[] {
  const projects = new Set(sending().map((i) => i.projectId));
  if (!projects.size) return [];
  const items: NeedItem[] = [];
  for (const a of listApprovals()) {
    if (!a.projectId || !projects.has(a.projectId)) continue;
    const own = origin(a.projectId, { runId: a.data?.runId, agentId: a.agentId });
    items.push({
      key: `a:${a.id}`,
      kind: 'approval',
      id: a.id,
      projectId: a.projectId,
      title: a.title,
      approval: a,
      routes: routesOf(a.projectId, own),
    });
  }
  for (const project of listProjects().filter((p) => projects.has(p.id)))
    for (const q of withProject(project, () => waitingQuestions())) {
      const own = origin(project.id, q);
      items.push({
        key: `q:${project.id}:${q.id}`,
        kind: 'question',
        id: q.id,
        projectId: project.id,
        title: `${q.agentName || 'An agent'} asks: ${q.question}`,
        question: q,
        routes: routesOf(project.id, own),
      });
    }
  return items;
}

// ---------- what is sent ----------
const canAlways = (a: Approval) => a.kind !== 'workflow' && a.kind !== 'setting' && a.kind !== 'tools';

/** The message for one item. bang: what starts a command in that chat (/allow, or !allow in Slack). */
export function needText(item: NeedItem, code: string, bang = '/'): string {
  if (item.approval) {
    const a = item.approval;
    const detail = String(a.detail ?? '').trim();
    // (a workflow checkpoint: its instructions, and what it goes on with; that can't be edited from a chat)
    const editable = (
      a.editable == null
        ? ''
        : typeof a.editable === 'string'
          ? a.editable
          : (JSON.stringify(a.editable, null, 2) ?? '')
    ).trim();
    const shown =
      !editable || editable === detail ? detail : detail ? `${detail}\n\nWhat it goes on with:\n${editable}` : editable;
    return [
      `Needs you: ${a.title}`,
      a.brainNote ? `The Brain passed this to you: ${a.brainNote}` : '',
      shown ? clip(shown, MAX_DETAIL) : '',
      `Reply ${bang}allow ${code}${canAlways(a) ? `, ${bang}always ${code}` : ''} or ${bang}deny ${code} (add why after the code).`,
    ]
      .filter(Boolean)
      .join('\n\n');
  }
  const q = item.question!;
  return [
    item.title,
    q.detail?.trim() ? clip(q.detail.trim(), MAX_DETAIL) : '',
    q.choices.map((c, i) => `${i + 1}. ${c}`).join('\n'),
    q.choices.length
      ? `Reply ${bang}answer ${code} and the number of a choice, or your own words. ${bang}deny ${code} skips it.`
      : `Reply ${bang}answer ${code} and your answer. ${bang}deny ${code} skips it.`,
  ]
    .filter(Boolean)
    .join('\n\n');
}

/** A short code for an item, not one the gateway uses for another. */
function codeFor(key: string, taken: Set<string>): string {
  const hash = BigInt(`0x${crypto.createHash('sha256').update(key).digest('hex').slice(0, 15)}`).toString(36);
  for (let n = 4; n <= hash.length; n++) if (!taken.has(hash.slice(0, n))) return hash.slice(0, n);
  return `${hash}${taken.size}`;
}

// Decided from a chat while a pass of sendNeeds may still hold what it read before: that pass must not write it back
// (or send it again). Each is kept until a pass that started after it is done.
const decided = new Map<string, number>();
let decisions = 0;
const decidedKey = (instanceId: string, key: string) => `${instanceId}\n${key}`;

/**
 * Sends each gateway what it hasn't sent yet (once per chat), and forgets what nobody waits on any more. A code stays
 * while its item waits, also when the chat it went to moved on (/new, /resume): the message with it is still there.
 * send: delivers one message to a chat (throws when it can't). Gives how many sends failed, to try again.
 */
export async function sendNeeds(
  send: (instance: GatewayInstance, chatKey: string, text: string) => Promise<void>,
): Promise<{ failed: number }> {
  const from = decisions;
  const items = collectNeeds();
  const waiting = new Set(items.map((it) => it.key));
  let failed = 0;
  for (const instance of sending()) {
    const gone = (key: string) => decided.has(decidedKey(instance.id, key));
    const was = readSent(instance.id);
    const next: Record<string, Sent> = {};
    for (const [key, s] of Object.entries(was)) if (waiting.has(key) && !gone(key)) next[key] = s;
    const save = () => {
      for (const key of Object.keys(next)) if (gone(key)) delete next[key];
      writeSent(instance.id, next);
    };
    const mine = items.filter((it) => it.routes.some((r) => r.instanceId === instance.id));
    for (const it of mine) {
      if (gone(it.key)) continue;
      const entry = (next[it.key] ??= {
        code: codeFor(it.key, new Set(Object.values(next).map((s) => s.code))),
        kind: it.kind,
        id: it.id,
        projectId: it.projectId,
        title: it.title,
        chats: [],
      });
      for (const r of it.routes.filter((x) => x.instanceId === instance.id && !entry.chats.includes(x.chatKey))) {
        if (gone(it.key)) break;
        try {
          await send(instance, r.chatKey, needText(it, entry.code, commandPrefix(instance)));
          entry.chats.push(r.chatKey);
        } catch {
          failed++;
        }
        save();
      }
    }
    if (Object.keys(was).length !== Object.keys(next).length || Object.keys(was).some((k) => !next[k])) save();
  }
  for (const [key, n] of decided) if (n < from) decided.delete(key);
  return { failed };
}

// ---------- deciding ----------
/** What a gateway sent that still waits, newest last. */
export function waitingFor(instanceId: string): (Sent & { key: string })[] {
  return Object.entries(readSent(instanceId)).map(([key, s]) => ({ key, ...s }));
}

export type Decision = 'allow' | 'always' | 'deny' | 'answer';

/** Decides an item a gateway sent, by its code. Gives what to say back. bang: what starts a command in that chat. */
export async function decideByCode(
  instanceId: string,
  code: string,
  how: Decision,
  rest: string,
  bang = '/',
): Promise<string> {
  const want = code.trim().toLowerCase();
  if (!want) return `Add the code from the message, like ${bang}${how} 4f2a.`;
  const item = waitingFor(instanceId).find((s) => s.code === want);
  if (!item) return `Nothing waits under ${want}: it may have been decided already. ${bang}needs shows what waits.`;
  const done = () => {
    decided.set(decidedKey(instanceId, item.key), decisions++);
    const sent = readSent(instanceId);
    delete sent[item.key];
    writeSent(instanceId, sent);
  };
  if (item.kind === 'approval') {
    if (how === 'answer') return `${want} is a permission request: ${bang}allow ${want} or ${bang}deny ${want}.`;
    // (a workflow checkpoint, a setting or tools asked for are decided each time, as in Athena)
    const asked = how === 'always' ? listApprovals().find((a) => a.id === item.id) : undefined;
    if (asked && !canAlways(asked))
      return `${want} can't be always allowed: ${bang}allow ${want} or ${bang}deny ${want}.`;
    const ok = decide(item.id, { approved: how !== 'deny', always: how === 'always', message: rest });
    done();
    if (!ok) return 'That was decided already.';
    return how === 'deny'
      ? `Denied: ${item.title}`
      : how === 'always'
        ? `Always allowed: ${item.title}`
        : `Allowed: ${item.title}`;
  }
  const project = listProjects().find((p) => p.id === item.projectId);
  if (!project) return 'Its project is gone.';
  if (how === 'allow' || how === 'always') return `${want} is a question: ${bang}answer ${want} and your answer.`;
  try {
    if (how === 'deny') {
      const q = withProject(project, () => dismissQuestion(item.id));
      done();
      return q.status === 'dismissed'
        ? 'Skipped it: the agent goes on without an answer.'
        : 'That was answered already.';
    }
    const words = rest.trim();
    if (!words) return `Add your answer: ${bang}answer ${want} and the number of a choice, or your own words.`;
    const q = await withProject(project, async () => {
      const asked = waitingQuestions().find((x) => x.id === item.id);
      const choices = asked?.choices || [];
      const n = /^\d+$/.test(words) ? Number(words) : 0;
      const choice =
        n >= 1 && n <= choices.length ? choices[n - 1] : choices.find((c) => c.toLowerCase() === words.toLowerCase());
      return answerQuestion(item.id, choice ? { choice } : { text: words });
    });
    done();
    return `Sent your answer to ${q.agentName || 'the agent'}${q.choice ? `: ${q.choice}` : ''}.`;
  } catch (e) {
    return e instanceof Error ? e.message : String(e);
  }
}
