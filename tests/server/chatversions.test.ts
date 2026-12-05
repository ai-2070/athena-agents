// Versions of an agent's chat (server/chatversions.ts): an edit or an answer asked for again keeps what was there as a
// version, the arrows go back and forth between them (with the forks further on kept in their own version), and a
// fork of the chat copies what was said up to a place.
import { describe, expect, it } from 'vitest';
import {
  MAX_VERSIONS,
  answerAgain,
  branchAt,
  forkInfo,
  forkItems,
  forkTitle,
  forksOf,
  showVersion,
  yourMessage,
} from '../../server/chatversions.ts';
import type { Chat, ChatItem } from '../../shared/types.ts';

const you = (text: string): ChatItem => ({ type: 'user', text });
const it_ = (text: string): ChatItem => ({ type: 'assistant', text });
const chat = (items: ChatItem[]): Chat => ({
  id: 'c1',
  agentId: 'a1',
  title: 'Plans',
  items,
  sessionId: 's1',
  createdAt: 1,
  updatedAt: 1,
});
const said = (c: Chat) => c.items.map((i) => ('text' in i ? i.text : i.type));

describe('chat versions', () => {
  it('an edit keeps the chat from your message on as a version, and the new one starts empty', () => {
    const c = chat([you('hi'), it_('hello'), you('write a poem'), it_('roses'), you('shorter'), it_('rose')]);
    const fork = branchAt(c, 2, 'edit');
    expect(said(c)).toEqual(['hi', 'hello']);
    expect(fork).toMatchObject({ at: 2, kind: 'edit', current: 1 });
    expect(fork.versions.map((v) => v.items.length)).toEqual([4, 0]);
    // the run that follows writes the new version
    c.items.push(you('write a song'), it_('la la'));
    expect(forkInfo(c)).toEqual([{ at: 2, kind: 'edit', count: 2, current: 1 }]);

    expect(showVersion(c, 2, 'edit', 0)).toBe(true);
    expect(said(c)).toEqual(['hi', 'hello', 'write a poem', 'roses', 'shorter', 'rose']);
    expect(forkInfo(c)).toEqual([{ at: 2, kind: 'edit', count: 2, current: 0 }]);
    expect(showVersion(c, 2, 'edit', 1)).toBe(true);
    expect(said(c)).toEqual(['hi', 'hello', 'write a song', 'la la']);
    // the one shown already: nothing changes
    expect(showVersion(c, 2, 'edit', 1)).toBe(false);
  });

  it('editing the same message again adds a version to its fork', () => {
    const c = chat([you('a'), it_('A')]);
    branchAt(c, 0, 'edit');
    c.items.push(you('b'), it_('B'));
    branchAt(c, 0, 'edit');
    c.items.push(you('c'), it_('C'));
    expect(forkInfo(c)).toEqual([{ at: 0, kind: 'edit', count: 3, current: 2 }]);
    showVersion(c, 0, 'edit', 1);
    expect(said(c)).toEqual(['b', 'B']);
  });

  it('asking again takes your message out too (the run sends it again), and keeps its answer as a version', () => {
    const c = chat([you('hi'), it_('hello'), you('name a color'), it_('red')]);
    const again = answerAgain(c, 2);
    expect(again).toMatchObject({ type: 'user', text: 'name a color' });
    expect(said(c)).toEqual(['hi', 'hello']);
    c.items.push(you('name a color'), it_('blue'));
    expect(forkInfo(c)).toEqual([{ at: 3, kind: 'answer', count: 2, current: 1 }]);
    showVersion(c, 3, 'answer', 0);
    expect(said(c)).toEqual(['hi', 'hello', 'name a color', 'red']);
  });

  it('forks further on stay with their own version, and come back with it', () => {
    const c = chat([you('one'), it_('1'), you('two'), it_('2')]);
    // the answer to "two" asked again: a fork at 3
    answerAgain(c, 2);
    c.items.push(you('two'), it_('2b'));
    // then "one" changed: the fork at 3 belongs to the version put away
    branchAt(c, 0, 'edit');
    c.items.push(you('uno'), it_('1!'));
    expect(forkInfo(c)).toEqual([{ at: 0, kind: 'edit', count: 2, current: 1 }]);
    showVersion(c, 0, 'edit', 0);
    expect(said(c)).toEqual(['one', '1', 'two', '2b']);
    expect(forkInfo(c)).toEqual([
      { at: 0, kind: 'edit', count: 2, current: 0 },
      { at: 3, kind: 'answer', count: 2, current: 1 },
    ]);
    showVersion(c, 3, 'answer', 0);
    expect(said(c)).toEqual(['one', '1', 'two', '2']);
    // and back to the edited one: the inner fork goes with the old version
    showVersion(c, 0, 'edit', 1);
    expect(said(c)).toEqual(['uno', '1!']);
    expect(forkInfo(c)).toEqual([{ at: 0, kind: 'edit', count: 2, current: 1 }]);
    showVersion(c, 0, 'edit', 0);
    expect(said(c)).toEqual(['one', '1', 'two', '2']);
  });

  it('keeps at most MAX_VERSIONS, dropping the oldest', () => {
    const c = chat([you('v0'), it_('A')]);
    for (let n = 1; n <= MAX_VERSIONS + 2; n++) {
      branchAt(c, 0, 'edit');
      c.items.push(you(`v${n}`));
    }
    const [fork] = forksOf(c);
    expect(fork.versions).toHaveLength(MAX_VERSIONS);
    expect(fork.current).toBe(MAX_VERSIONS - 1);
    showVersion(c, 0, 'edit', 0);
    expect(said(c)).toEqual(['v3']);
  });

  it('refuses what is not there, and leaves out forks that no longer fit the chat', () => {
    const c = chat([you('hi'), it_('hello')]);
    expect(() => showVersion(c, 0, 'edit', 1)).toThrow(/no other versions/);
    branchAt(c, 0, 'edit');
    c.items.push(you('hey'));
    expect(() => showVersion(c, 0, 'edit', 5)).toThrow(/has 2 versions/);
    expect(() => branchAt(c, 9, 'edit')).toThrow(/not in the chat/);
    c.forks!.push({ at: 40, kind: 'edit', versions: [{ items: [] }, { items: [] }], current: 0 });
    expect(forkInfo(c)).toEqual([{ at: 0, kind: 'edit', count: 2, current: 1 }]);
  });

  it('only your own messages can be changed or asked again', () => {
    const c = chat([
      you('mine'),
      { type: 'user', text: 'from a teammate', from: 'Writer' },
      { type: 'user', text: 'team post', teamMessageId: 'm1' },
      it_('answer'),
    ]);
    expect(yourMessage(c, 0)?.text).toBe('mine');
    expect(yourMessage(c, 1)).toBeNull();
    expect(yourMessage(c, 2)).toBeNull();
    expect(yourMessage(c, 3)).toBeNull();
    expect(() => answerAgain(c, 1)).toThrow(/your own/);
  });

  it('a fork copies the messages up to a place, and is named after the chat', () => {
    const c = chat([you('a'), it_('A'), you('b'), it_('B')]);
    const copied = forkItems(c, 2);
    expect(copied.map((i) => ('text' in i ? i.text : ''))).toEqual(['a', 'A']);
    (copied[0] as { text: string }).text = 'changed';
    expect((c.items[0] as { text: string }).text).toBe('a');
    expect(forkItems(c)).toHaveLength(4);
    expect(forkItems(c, 99)).toHaveLength(4);
    expect(forkTitle('Plans')).toBe('Plans (fork)');
    expect(forkTitle('Plans (fork)')).toBe('Plans (fork)');
    expect(forkTitle('')).toBe('Chat (fork)');
  });
});
