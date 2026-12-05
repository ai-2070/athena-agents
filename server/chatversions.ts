// Versions of an agent's chat (ChatFork in shared/types.ts). Changing one of your messages, or asking for an answer
// again, keeps what was there as a version you can go back to (the < > arrows under the message). The chat's items
// are the version shown; each fork keeps the other versions from where they part, with the forks further on in
// them. Only the version shown is the conversation: the agent's memory starts over from it (engines.rewound).
// Items are only ever added at the end of a chat, so where a fork parts stays where it is.
// An answer fork and an edit fork can part at the same place (your message came right after an empty answer): the
// answer's versions hold the edit fork, since another answer to the message before means everything after it differs.
import { isReset } from '../shared/context.ts';
import type { Chat, ChatFork, ChatForkInfo, ChatItem, ChatVersion } from '../shared/types.ts';

/** The most versions one place keeps: past this, the oldest one not shown goes. */
export const MAX_VERSIONS = 30;
/** The most versions not shown a whole chat keeps, the forks inside them counted (the file is written whole on every
 *  save): past this, the place with the most loses its oldest. */
export const MAX_KEPT = 60;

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
    .sort((a, b) => a.at - b.at || (a.kind === b.kind ? 0 : a.kind === 'answer' ? -1 : 1));
}

/** Whether fork `f` holds the place (`at`, `kind`), so stays shown when that place gets another version; otherwise
 *  it is in that place's versions. */
const outside = (f: ChatFork, at: number, kind: ChatFork['kind']): boolean =>
  f.at < at || (f.at === at && kind === 'edit' && f.kind === 'answer');

/** Splits the forks around a place: the one there, those outside it, and those in the version shown from it. */
function around(forks: ChatFork[], at: number, kind: ChatFork['kind']) {
  const same = forks.find((f) => f.at === at && f.kind === kind);
  return {
    same,
    before: forks.filter((f) => f !== same && outside(f, at, kind)),
    after: forks.filter((f) => f !== same && !outside(f, at, kind)),
  };
}

/** The forks as the chat page shows them: where, which kind, how many versions and which one shows. */
export function forkInfo(chat: Pick<Chat, 'items' | 'forks'>): ChatForkInfo[] {
  return forksOf(chat).map((f) => ({ at: f.at, kind: f.kind, count: f.versions.length, current: f.current }));
}

const version = (items: ChatItem[], forks: ChatFork[]): ChatVersion => (forks.length ? { items, forks } : { items });

/** The oldest version not shown goes. */
function dropOldest(fork: ChatFork): void {
  const drop = fork.current === 0 ? 1 : 0;
  fork.versions.splice(drop, 1);
  if (drop < fork.current) fork.current--;
}

/** Every fork of the chat, those inside its versions too. */
function everyFork(forks: readonly ChatFork[] | undefined, out: ChatFork[] = []): ChatFork[] {
  for (const f of forks || []) {
    out.push(f);
    for (const v of f.versions) everyFork(v.forks, out);
  }
  return out;
}

/** How many versions not shown the chat keeps, the forks inside them counted. */
export const keptVersions = (chat: Pick<Chat, 'forks'>): number =>
  everyFork(chat.forks).reduce((n, f) => n + f.versions.length - 1, 0);

/** More than MAX_VERSIONS in the place, or MAX_KEPT in the chat: the oldest ones not shown go. */
function keepFew(chat: Chat, fork: ChatFork): void {
  while (fork.versions.length > MAX_VERSIONS) dropOldest(fork);
  while (keptVersions(chat) > MAX_KEPT)
    dropOldest(everyFork(chat.forks).reduce((a, b) => (b.versions.length > a.versions.length ? b : a)));
}

/** The chat from `at` on is kept as a version, and a new, empty one shows (the run that follows writes it).
 *  A fork already there gets one more version. Nothing there (an answer that never came) isn't kept: null, unless
 *  the place has versions already (the empty one shown is then the new one). */
export function branchAt(chat: Chat, at: number, kind: ChatFork['kind']): ChatFork | null {
  if (!Number.isInteger(at) || at < 0 || at > chat.items.length) throw new Error('That place is not in the chat.');
  // (the forks further on belong to the version being put away)
  const { same, before, after } = around(forksOf(chat), at, kind);
  const kept = version(chat.items.slice(at), after);
  chat.items = chat.items.slice(0, at);
  if (!kept.items.length && !kept.forks) {
    chat.forks = same ? [...before, same] : before;
    if (same) same.versions[same.current] = { items: [] };
    return same ?? null;
  }
  const fork = same || { at, kind, versions: [], current: 0 };
  if (same) fork.versions[fork.current] = kept;
  else fork.versions.push(kept);
  fork.versions.push({ items: [] });
  fork.current = fork.versions.length - 1;
  chat.forks = [...before, fork];
  keepFew(chat, fork);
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

/** Whether your message at `at`, changed or asked again, starts the agent's memory over (marked fresh). A Clear memory
 *  after it with nothing said since goes with the version put away; without this the new version would bring back
 *  what was cleared. A fresh message stays fresh when changed or asked again. */
export function freshAgain(chat: Pick<Chat, 'items'>, at: number): boolean {
  const it = chat.items[at];
  if (it?.type === 'user' && it.fresh) return true;
  const reset = chat.items.findLastIndex(isReset);
  return reset > at && chat.items.slice(reset + 1).every((i) => i.type === 'meta');
}

/** Shows another version of the chat from a fork on. False when it is the one shown already. */
export function showVersion(chat: Chat, at: number, kind: ChatFork['kind'], which: number): boolean {
  const forks = forksOf(chat);
  const fork = forks.find((f) => f.at === at && f.kind === kind);
  if (!fork) throw new Error('That message has no other versions.');
  if (!Number.isInteger(which) || which < 0 || which >= fork.versions.length)
    throw new Error(`That message has ${fork.versions.length} versions.`);
  if (which === fork.current) return false;
  const { before, after } = around(forks, at, kind);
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
