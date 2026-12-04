// Where a gateway chat can talk (/new, /resume): the conversations of the gateway's own Brain, team or agent in its
// project, the app's and every gateway's together. Each has an id /resume takes (its last 8 characters do too), and a
// plain transcript for Settings. Call these in the gateway's project (inInstanceProject).
import { activeProject, agents, chats } from '../store.ts';
import { brainAnswering, brainThreads, gatewayBrainConversations, history, openBrainThread } from '../overseer.ts';
import { getThread, isTeamBusy, openTeamThread, teamThreads } from '../teams.ts';
import { existingPrivateTeamId, privateTeamRecord, privateTeams } from '../private-conversations.ts';
import { threadTitle } from '../pastchats.ts';
import { BRAIN_ID } from '../brainmcp.ts';
import { conversationOf, instances, listChats, sessionOf } from './store.ts';
import type {
  Chat,
  GatewayChat,
  GatewayConversation,
  GatewayInstance,
  GatewaySession,
  GatewayTranscript,
} from '../../shared/types.ts';

/** A conversation it can talk in, and how to talk there. */
export interface Resumable extends GatewayConversation {
  session: GatewaySession;
  /** The open one of the Brain's or team's chats in the app. */
  current?: boolean;
  /** One of their past conversations: opened in the app first (the one open there goes with the others). Gives why
   *  it can't be now (work going on in the open one would stop), or null when it is open. */
  reopen?: () => string | null;
}

/** The shortest end of an id /resume takes on its own. */
export const SHORT_FROM = 6;
/** The id as people type it: its last 8 characters. */
export const shortId = (id: string): string => id.slice(-8);

const APP = 'Athena';
const BUSY = (who: string) =>
  `${who} is still working in the conversation open in Athena, and opening another one would stop that. Try again when it is done.`;
const isGateway = (conversationId: string | undefined): conversationId is string => !!conversationId?.startsWith('gw-');

/** Which gateway chat had each private conversation ("Phone · Ann"), across the project's gateways. */
function gatewayNames(projectId: string): Map<string, string> {
  const names = new Map<string, string>();
  for (const i of instances.list().filter((x) => x.projectId === projectId))
    for (const c of listChats(i.id)) {
      const where = `${i.name} · ${c.title}`;
      names.set(conversationOf(i.id, c.key), where);
      const now = sessionOf(c);
      if (now.kind === 'private') names.set(now.conversationId, where);
    }
  return names;
}

const firstOf = (texts: (string | null | undefined)[]) => threadTitle(texts.find((t) => !!t?.trim()) ?? undefined);

function agentTitle(chat: Chat): string {
  if (chat.title && chat.title !== 'New chat') return chat.title;
  return firstOf(chat.items.map((i) => (i.type === 'user' ? i.text : null)));
}

/** Everything the gateway's Brain, team or agent has talked in, newest first. */
export function resumables(instance: GatewayInstance): Resumable[] {
  const pid = activeProject().id;
  const names = gatewayNames(pid);
  const gateway = (conversationId: string) => names.get(conversationId) || 'A gateway';
  const t = instance.target;
  const out: Resumable[] = [];
  if (t.kind === 'agent') {
    for (const c of chats.all(t.id)) {
      // (a member's session for a team chat is the team's; a Tasks board task's chat is the task's)
      if (c.teamId || !c.items.length || (c.conversationId && !isGateway(c.conversationId))) continue;
      const last = c.items.at(-1)?.ts || c.updatedAt;
      const base = { title: agentTitle(c), updatedAt: last, count: c.items.length };
      if (isGateway(c.conversationId))
        out.push({
          ...base,
          id: c.conversationId,
          where: gateway(c.conversationId),
          session: { kind: 'private', conversationId: c.conversationId },
        });
      else
        out.push({
          ...base,
          id: c.id,
          where: APP,
          session: { kind: 'chat', chatId: c.id },
          open: { agentId: t.id, chatId: c.id },
        });
    }
  } else if (t.kind === 'brain') {
    for (const th of brainThreads(pid))
      if (th.count && th.id)
        out.push({
          id: th.id,
          title: th.title,
          where: APP,
          updatedAt: th.updatedAt,
          count: th.count,
          session: { kind: 'app' },
          open: { brain: true },
          ...(th.open
            ? { current: true }
            : {
                reopen: () => {
                  if (brainAnswering(pid)) return BUSY('The Brain');
                  openBrainThread(th.id, pid);
                  return null;
                },
              }),
        });
    for (const { conversationId, messages } of gatewayBrainConversations(pid))
      if (messages.length)
        out.push({
          id: conversationId,
          title: firstOf(messages.map((m) => (m.role === 'user' ? m.text : null))),
          where: gateway(conversationId),
          updatedAt: messages.at(-1)?.ts || 0,
          count: messages.length,
          session: { kind: 'private', conversationId },
        });
  } else {
    for (const th of teamThreads(t.id))
      if (th.count && th.id)
        out.push({
          id: th.id,
          title: th.title,
          where: APP,
          updatedAt: th.updatedAt,
          count: th.count,
          session: { kind: 'app' },
          open: { teamId: t.id },
          ...(th.open
            ? { current: true }
            : {
                reopen: () => {
                  if (isTeamBusy(t.id)) return BUSY('The team');
                  openTeamThread(t.id, th.id);
                  return null;
                },
              }),
        });
    for (const team of privateTeams()) {
      const record = privateTeamRecord(team.id);
      if (!record || record.target.id !== t.id || !isGateway(record.conversationId)) continue;
      const messages = getThread(team.id, 10000).messages;
      if (!messages.length) continue;
      out.push({
        id: record.conversationId,
        title: firstOf(messages.map((m) => (m.from === 'user' ? m.text : null))),
        where: gateway(record.conversationId),
        updatedAt: messages.at(-1)?.ts || 0,
        count: messages.length,
        session: { kind: 'private', conversationId: record.conversationId },
      });
    }
  }
  return out.sort((a, b) => b.updatedAt - a.updatedAt);
}

/** The conversation an id names: the whole id, or an end of it at least SHORT_FROM long that only one has. */
export function findResumable(list: Resumable[], ref: string): Resumable | 'many' | null {
  const want = ref.trim().toLowerCase();
  if (!want) return null;
  const exact = list.find((r) => r.id.toLowerCase() === want);
  if (exact) return exact;
  if (want.length < SHORT_FROM) return null;
  const ends = list.filter((r) => r.id.toLowerCase().endsWith(want));
  return ends.length > 1 ? 'many' : (ends[0] ?? null);
}

/** Where a chat talks now, as /resume would name it (a new conversation nothing was said in yet: no id), or null
 *  when it is gone. */
export function currentConversation(
  instance: GatewayInstance,
  chat: GatewayChat,
  list = resumables(instance),
): Resumable | null {
  const session = sessionOf(chat);
  const t = instance.target;
  if (session.kind === 'private')
    return (
      list.find((r) => r.id === session.conversationId) ?? {
        id: session.conversationId,
        title: 'New conversation',
        where: `${instance.name} · ${chat.title}`,
        updatedAt: chat.lastAt,
        count: 0,
        session,
      }
    );
  if (session.kind === 'chat') {
    const found = list.find((r) => r.id === session.chatId);
    if (found || t.kind !== 'agent') return found ?? null;
    // (still there, with nothing said in it now)
    const c = chats.get(t.id, session.chatId);
    return c
      ? {
          id: c.id,
          title: agentTitle(c),
          where: APP,
          updatedAt: c.updatedAt,
          count: 0,
          session,
          open: { agentId: t.id, chatId: c.id },
        }
      : null;
  }
  if (t.kind === 'agent') return null;
  // (the open one is new, as after New chat in Athena: nothing was said in it yet)
  return (
    list.find((r) => r.current) ?? {
      id: '',
      title: 'A new conversation',
      where: APP,
      updatedAt: chat.lastAt,
      count: 0,
      session,
      open: t.kind === 'brain' ? { brain: true } : { teamId: t.id },
    }
  );
}

const MAX_TRANSCRIPT = 200;

/** What was said in the conversation a chat talks in now, oldest first. */
export function transcript(instance: GatewayInstance, chat: GatewayChat): GatewayTranscript {
  const session = sessionOf(chat);
  const t = instance.target;
  const pid = activeProject().id;
  const title = currentConversation(instance, chat)?.title || chat.title;
  const out: GatewayTranscript['messages'] = [];
  if (t.kind === 'agent') {
    const name = agents.get(t.id)?.name || 'The agent';
    const c =
      session.kind === 'chat'
        ? chats.get(t.id, session.chatId)
        : session.kind === 'private'
          ? chats.all(t.id).find((x) => x.conversationId === session.conversationId && !x.teamId)
          : null;
    for (const i of c?.items || []) {
      if (i.type === 'user' || i.type === 'steer')
        out.push({ from: i.from || 'You', text: i.text, ts: i.ts || 0, you: true });
      else if (i.type === 'assistant' && i.text.trim())
        out.push({ from: name, text: i.text, ts: i.ts || 0, you: false });
    }
  } else if (t.kind === 'brain') {
    const messages = history(pid, session.kind === 'private' ? session.conversationId : undefined);
    for (const m of messages)
      out.push(
        m.role === 'user'
          ? { from: m.from || 'You', text: m.text, ts: m.ts, you: true }
          : { from: 'Brain', text: m.text, ts: m.ts, you: false },
      );
  } else {
    const teamId = session.kind === 'private' ? existingPrivateTeamId(session.conversationId, t.id) : t.id;
    for (const m of teamId ? getThread(teamId, MAX_TRANSCRIPT).messages : []) {
      if (m.from === 'system' || m.quiet) continue;
      const from =
        m.from === 'user'
          ? m.sender || 'You'
          : m.from === 'brain' || m.from === BRAIN_ID
            ? 'Brain'
            : agents.get(m.from)?.name || m.sender || m.from;
      out.push({ from, text: m.text, ts: m.ts, you: m.from === 'user' });
    }
  }
  return { title, messages: out.slice(-MAX_TRANSCRIPT) };
}
