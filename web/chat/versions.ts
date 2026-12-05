// Where an agent chat shows its message actions: under each of your messages (Edit, Copy) and under the end of each
// answer to one (Copy, Regenerate, Fork from here), with the < 2/3 > arrows where the chat has other versions (the
// server's forks: shared/types.ts ChatFork). Worked out from the UI messages (their metadata.seq is the item's place).
import type { ChatForkInfo } from '../../shared/types.ts';
import type { ChatMessage } from './messages.ts';
import { readUser } from './messages.ts';

/** The actions under one message. */
export interface MessageBar {
  /** under your message (user), or under the end of its answer (answer) */
  kind: 'user' | 'answer';
  /** your message's place in the chat */
  seq: number;
  /** the versions whose arrows show here */
  fork?: ChatForkInfo;
  /** answer: where a fork from here ends (the next message's place); none: the whole chat */
  upto?: number;
  /** your message with no answer after it: it can be asked again from here */
  unanswered?: boolean;
  /** the newest turn (its actions always show) */
  last: boolean;
  /** what Copy copies */
  text: string;
}

const textOf = (m: ChatMessage): string =>
  m.parts
    .map((p) => (p.type === 'text' ? p.text : ''))
    .join('')
    .trim();

/** The bars, by the id of the message they go under. Only your own messages (not another agent's or a team's) get
 *  them: those are the ones that can be changed and asked again. */
export function messageBars(
  messages: readonly ChatMessage[],
  versions: readonly ChatForkInfo[],
): Map<string, MessageBar> {
  const out = new Map<string, MessageBar>();
  // (your newest message: one from a teammate or a team after it doesn't hide its actions)
  const lastUser = messages.findLastIndex((m) => m.role === 'user' && m.metadata?.seq != null && !m.metadata?.from);
  for (let i = 0; i < messages.length; i++) {
    const m = messages[i];
    const seq = m.metadata?.seq;
    if (m.role !== 'user' || seq == null || m.metadata?.from) continue;
    // the answer: up to the next message of anyone's
    let end = i + 1;
    while (end < messages.length && messages[end].role !== 'user') end++;
    const answer = messages.slice(i + 1, end);
    const answerFork = versions.find((f) => f.kind === 'answer' && f.at === seq + 1);
    const last = i === lastUser;
    out.set(m.id, {
      kind: 'user',
      seq,
      fork: versions.find((f) => f.kind === 'edit' && f.at === seq) ?? (answer.length ? undefined : answerFork),
      ...(answer.length ? {} : { unanswered: true }),
      last,
      text: readUser(m).text,
    });
    if (!answer.length) continue;
    const upto = messages[end]?.metadata?.seq;
    out.set(answer[answer.length - 1].id, {
      kind: 'answer',
      seq,
      ...(answerFork ? { fork: answerFork } : {}),
      ...(upto != null ? { upto } : {}),
      last,
      text: answer.map(textOf).filter(Boolean).join('\n\n'),
    });
  }
  return out;
}

/** A short mark of a bar, for the long chat's remembered heights (a bar that changes changes the row). */
export const barSig = (bar: MessageBar | undefined): string =>
  bar ? `${bar.kind}${bar.fork ? `:${bar.fork.current}/${bar.fork.count}` : ''}${bar.last ? '!' : ''}` : '';

/** The messages before your message at `seq` (what stays shown while it is changed or asked again). */
export function before(messages: readonly ChatMessage[], seq: number): ChatMessage[] {
  const i = messages.findIndex((m) => m.role === 'user' && m.metadata?.seq === seq);
  return i < 0 ? [...messages] : messages.slice(0, i);
}
