// A form over something saved that others change too: what a save sends, and what follows.
import { describe, expect, it } from 'vitest';
import { changedFields, mergeNames, rebase } from '../../web/draft.ts';

describe('changedFields()', () => {
  it('has what differs, emptied fields included, and nothing else', () => {
    const was = { name: 'A', about: 'x', list: ['a'], deep: { n: 1 } };
    expect(changedFields({ ...was }, was)).toEqual({});
    expect(changedFields({ name: 'A', about: '', list: [], deep: { n: 1 } }, was)).toEqual({ about: '', list: [] });
    expect(changedFields({ ...was, deep: { n: 2 } }, was)).toEqual({ deep: { n: 2 } });
  });
});

describe('rebase()', () => {
  it('keeps your edits and takes the rest as it is saved now', () => {
    const was = { name: 'A', about: 'x', on: true };
    expect(rebase({ name: 'Mine', about: 'x', on: true }, was, { name: 'A', about: 'y', on: false })).toEqual({
      name: 'Mine',
      about: 'y',
      on: false,
    });
    expect(rebase({ name: 'Mine', about: 'x', on: true }, was, { name: 'Theirs', about: 'x', on: true }).name).toBe(
      'Mine',
    );
  });

  it('puts together a list changed on both sides', () => {
    expect(mergeNames(['a', 'c'], ['a', 'b'], ['a', 'b', 'd'])).toEqual(['a', 'd', 'c']);
    expect(rebase({ skills: ['a', 'mine'] }, { skills: ['a'] }, { skills: ['a', 'theirs'] })).toEqual({
      skills: ['a', 'theirs', 'mine'],
    });
  });
});
