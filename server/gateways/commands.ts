// Commands a gateway answers itself, never sending them on: /help, /status, /new, /resume (like Hermes Agent's: go on
// in another conversation of the same Brain, team or agent, from the app or a gateway, in the gateway's project), and
// for what needs you /needs, /allow, /always, /deny and /answer. Slack keeps /words for its own commands, so ! works
// too (!resume). Resuming and deciding are for people on the gateway's user list only: a Slack or Discord bot can be
// open to everyone in a workspace or channel, and these reach your own chats and your approvals.
import { commandPrefix, conversationOf, setSession, targetName } from './store.ts';
import { currentConversation, findResumable, resumables, SHORT_FROM, shortId } from './sessions.ts';
import { decideByCode, waitingFor } from './needs.ts';
import type { Decision } from './needs.ts';
import type { GatewayChat, GatewayInstance } from '../../shared/types.ts';

export const COMMANDS = [
  'help',
  'start',
  'status',
  'new',
  'resume',
  'needs',
  'allow',
  'always',
  'deny',
  'answer',
] as const;
export type CommandName = (typeof COMMANDS)[number];
export interface Command {
  name: CommandName;
  /** What came after it. */
  arg: string;
}

/** Commands that take nothing after them: with words after, it is a message for the agents ("/new idea: …"). */
const BARE: CommandName[] = ['help', 'status', 'new', 'needs'];

/** A command the gateway knows ("/resume 1a2b3c4d", "!resume"), or null: a message for the agents. "/resume_1a2b3c4d"
 *  is "/resume 1a2b3c4d" (Telegram makes it one tap). (Telegram takes "@this_bot" out of "/resume@this_bot"; one for
 *  another bot isn't ours.) */
export function parseCommand(text: string): Command | null {
  const m = /^[/!]([a-z]+)(?:_([a-z0-9]+))?(?:\s+([\s\S]*))?$/i.exec(text.trim());
  const name = m?.[1].toLowerCase();
  if (!m || !name || !(COMMANDS as readonly string[]).includes(name)) return null;
  if (m[2] && (name !== 'resume' || m[3])) return null;
  const arg = (m[2] || m[3] || '').trim();
  if (arg && BARE.includes(name as CommandName)) return null;
  return { name: name as CommandName, arg };
}

/** How to go on in a conversation: "/resume_1a2b3c4d", one tap in Telegram (typed elsewhere, or "/resume 1a2b3c4d"). */
export const resumeCommand = (bang: string, id: string): string =>
  /^[a-z0-9]+$/i.test(shortId(id)) ? `${bang}resume_${shortId(id)}` : `${bang}resume ${shortId(id)}`;

export interface CommandContext {
  instance: GatewayInstance;
  chat: GatewayChat;
  sender: { id: string; name: string };
}

const MINUTE = 60_000;
function ago(ts: number): string {
  const ms = Date.now() - ts;
  if (ms < MINUTE) return 'just now';
  if (ms < 60 * MINUTE) return `${Math.round(ms / MINUTE)} min ago`;
  if (ms < 48 * 60 * MINUTE) return `${Math.round(ms / (60 * MINUTE))} h ago`;
  return `${Math.round(ms / (24 * 60 * MINUTE))} days ago`;
}

const messages = (n: number) => `${n} message${n === 1 ? '' : 's'}`;

const LISTED_ONLY: CommandName[] = ['resume', 'needs', 'allow', 'always', 'deny', 'answer'];
const RESUME_LIST = 10;

/** What to say back to a command. Call it in the gateway's project. */
export async function runCommand(ctx: CommandContext, cmd: Command): Promise<string> {
  const { instance, chat, sender } = ctx;
  const who = targetName(instance) || 'who answers';
  const bang = commandPrefix(instance);
  if (LISTED_ONLY.includes(cmd.name) && !instance.users.includes(sender.id))
    return `Only people on this bot's user list can do that. Add your ID (${sender.id}) in Athena: Settings → Gateways → ${instance.name} → Edit.`;
  switch (cmd.name) {
    case 'help':
    case 'start':
      return [
        `This chat talks with ${who}. Commands:`,
        `${bang}status: where this chat talks now, and its ID`,
        `${bang}new: start a new conversation`,
        `${bang}resume: the conversations with ${who} you can go on in, from Athena and the gateways`,
        `${bang}resume ID: go on in one of them (the last 8 characters of the ID are enough)`,
        ...(instance.needsYou
          ? [
              `${bang}needs: what waits for you`,
              `${bang}allow CODE, ${bang}always CODE, ${bang}deny CODE (and why): answer a permission request`,
              `${bang}answer CODE and a choice's number or your words: answer an agent's question`,
            ]
          : []),
      ].join('\n');
    case 'status': {
      const now = currentConversation(instance, chat);
      if (!now) return `This chat talks with ${who}, in a conversation that is gone. ${bang}new starts afresh.`;
      return [
        `This chat talks with ${who} in “${now.title}” (${now.where}${now.count ? `, ${messages(now.count)}` : ''}).`,
        // (a conversation nothing was said in yet isn't one /resume offers)
        now.id && now.count
          ? `ID: ${shortId(now.id)}. ${resumeCommand(bang, now.id)} goes on in it from another chat.`
          : '',
      ]
        .filter(Boolean)
        .join('\n');
    }
    case 'new': {
      const before = currentConversation(instance, chat);
      setSession(instance.id, chat.key, {
        kind: 'private',
        conversationId: conversationOf(instance.id, chat.key, String(Date.now())),
      });
      return [
        `Started a new conversation with ${who}.`,
        before?.id && before.count ? `${resumeCommand(bang, before.id)} goes back to the last one.` : '',
      ]
        .filter(Boolean)
        .join(' ');
    }
    case 'resume': {
      const list = resumables(instance);
      const now = currentConversation(instance, chat, list);
      if (!cmd.arg) {
        if (!list.length) return `There is no conversation with ${who} to go on in yet.`;
        // one short block each, apart from the next: a chat app wraps one long line into a wall of text. (The title in
        // quotes: a title like "/start" would be a command link.)
        return [
          `Conversations with ${who}, newest first:`,
          ...list
            .slice(0, RESUME_LIST)
            .map((r, i) =>
              [
                `${i + 1}. “${r.title}”${now && r.id === now.id ? ' (this chat)' : ''}`,
                `${r.where} · ${ago(r.updatedAt)}`,
                resumeCommand(bang, r.id),
              ].join('\n'),
            ),
          `Send one of the ${bang}resume commands to go on in that conversation.`,
        ].join('\n\n');
      }
      const found = findResumable(list, cmd.arg);
      if (found === 'many') return `Several conversations end in ${cmd.arg}: give more of the ID.`;
      if (!found)
        return cmd.arg.length < SHORT_FROM
          ? `Give at least ${SHORT_FROM} characters of the ID. ${bang}resume lists them.`
          : `No conversation with ${who} has the ID ${cmd.arg}. ${bang}resume lists them.`;
      if (now && found.id === now.id) return `This chat already talks in “${found.title}”.`;
      const refused = found.reopen?.();
      if (refused) return refused;
      setSession(instance.id, chat.key, found.session);
      return [
        `Going on in “${found.title}” (${found.where}, ${messages(found.count)}). Your next message goes there.`,
        found.where === 'Athena' ? 'It shows in Athena as it goes.' : '',
        found.reopen ? `It is the open conversation of ${who} in Athena now.` : '',
      ]
        .filter(Boolean)
        .join(' ');
    }
    case 'needs': {
      const list = waitingFor(instance.id);
      if (!list.length) return 'Nothing waits for you.';
      return ['Waiting for you:', ...list.map((s) => `${s.code} · ${s.title}`)].join('\n');
    }
    default: {
      const code = cmd.arg.split(/\s+/)[0] || '';
      return decideByCode(instance.id, code, cmd.name as Decision, cmd.arg.slice(code.length).trim(), bang);
    }
  }
}
