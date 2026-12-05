// Versions of an agent's chat (ChatFork in shared/types.ts). Changing one of your messages, or asking for an answer
// again, keeps what was there as a version you can go back to (the < > arrows under the message). The chat's items
// are the version shown; each fork keeps the other versions from where they part, with the forks further on in
// them. Only the version shown is the conversation: the agent's memory starts over from it (engines.rewound).
// Items are only ever added at the end of a chat, so where a fork parts stays where it is.
import type { Chat, ChatFork, ChatForkInfo, ChatItem, ChatVersion } from '../shared/types.ts';

/** The most versions one place keeps: past this, the oldest one not shown goes. */
export const MAX_VERSIONS = 30;

type UserItem = Extract<ChatItem, { type: 'user' }>;

/** Your own message at `at` (not one from another agent, a team or a routine), or null. */
export function yourMessage(chat: Pick<Chat, 'items'>, at: number): UserItem | null {
  const it = chat.items[at];
  return it?.type === 'user' && !it.from && !it.teamMessageId ? it : null;
}

const fine = (f: ChatFork, length: number): boolean =>
  !!f &&
  Number.isInteger(f.at) &&
  f.at >= 0 &&
  f.at <= length &&
  (f.kind === 'edit' || f.kind === 'answer') &&
  Array.isArray(f.versions) &&
  f.versions.length > 1 &&
  Number.isInteger(f.current) &&
  f.current >= 0 &&
  f.current < f.versions.length;

/** The chat's forks, in order, without any that no longer fit its items (a hand-edited file). */
export function forksOf(chat: Pick<Chat, 'items' | 'forks'>): ChatFork[] {
  return (Array.isArray(chat.forks) ? chat.forks : [])
    .filter((f) => fine(f, chat.items.length))
    .sort((a, b) => a.at - b.at);
}

/** The forks as the chat page shows them: where, which kind, how many versions and which one shows. */
export function forkInfo(chat: Pick<Chat, 'items' | 'forks'>): ChatForkInfo[] {
  return forksOf(chat).map((f) => ({ at: f.at, kind: f.kind, count: f.versions.length, current: f.current }));
}

const version = (items: ChatItem[], forks: ChatFork[]): ChatVersion => (forks.length ? { items, forks } : { items });

/** More than MAX_VERSIONS: the oldest ones not shown go. */
function keepFew(fork: ChatFork): void {
  while (fork.versions.length > MAX_VERSIONS) {
    const drop = fork.current === 0 ? 1 : 0;
    fork.versions.splice(drop, 1);
    if (drop < fork.current) fork.current--;
  }
}

/** The chat from `at` on is kept as a version, and a new, empty one shows (the run that follows writes it).
 *  A fork already there gets one more version. */
export function branchAt(chat: Chat, at: number, kind: ChatFork['kind']): ChatFork {
  if (!Number.isInteger(at) || at < 0 || at > chat.items.length) throw new Error('That place is not in the chat.');
  const forks = forksOf(chat);
  const same = forks.find((f) => f.at === at && f.kind === kind);
  const before = forks.filter((f) => f.at < at);
  // (the forks further on belong to the version being put away)
  const after = forks.filter((f) => f !== same && f.at >= at);
  const kept = version(chat.items.slice(at), after);
  const fork = same || { at, kind, versions: [], current: 0 };
  if (same) fork.versions[fork.current] = kept;
  else fork.versions.push(kept);
  fork.versions.push({ items: [] });
  fork.current = fork.versions.length - 1;
  keepFew(fork);
  chat.items = chat.items.slice(0, at);
  chat.forks = [...before, fork];
  return fork;
}

/** Your message at `at` asked again: its answer is kept as a version, and the message itself is taken out too (the
 *  run sends it again, which puts it back where it was). */
export function answerAgain(chat: Chat, at: number): UserItem {
  const said = yourMessage(chat, at);
  if (!said) throw new Error('Only the answer to one of your own messages can be asked for again.');
  branchAt(chat, at + 1, 'answer');
  chat.items = chat.items.slice(0, at);
  return said;
}

/** Shows another version of the chat from a fork on. False when it is the one shown already. */
export function showVersion(chat: Chat, at: number, kind: ChatFork['kind'], which: number): boolean {
  const forks = forksOf(chat);
  const fork = forks.find((f) => f.at === at && f.kind === kind);
  if (!fork) throw new Error('That message has no other versions.');
  if (!Number.isInteger(which) || which < 0 || which >= fork.versions.length)
    throw new Error(`That message has ${fork.versions.length} versions.`);
  if (which === fork.current) return false;
  const before = forks.filter((f) => f.at < at);
  const after = forks.filter((f) => f !== fork && f.at >= at);
  fork.versions[fork.current] = version(chat.items.slice(at), after);
  const next = fork.versions[which];
  fork.versions[which] = { items: [] };
  fork.current = which;
  chat.items = [...chat.items.slice(0, at), ...(Array.isArray(next.items) ? next.items : [])];
  chat.forks = [...before, fork, ...(Array.isArray(next.forks) ? next.forks : [])];
  // (forks from a hand-edited file that no longer fit go)
  chat.forks = forksOf(chat);
  return true;
}

/** What a fork of the chat starts with: its messages before `upto` (all of them when left out), as copies. */
export function forkItems(chat: Pick<Chat, 'items'>, upto?: number): ChatItem[] {
  const end = upto == null ? chat.items.length : Math.max(0, Math.min(chat.items.length, Math.floor(upto)));
  return structuredClone(chat.items.slice(0, end));
}

/** A fork's name: the chat's, marked as a fork. */
export function forkTitle(title: string): string {
  const base = (title || 'Chat').replace(/\s+\(fork(?: \d+)?\)$/, '').trim() || 'Chat';
  return `${base.slice(0, 110)} (fork)`;
}
