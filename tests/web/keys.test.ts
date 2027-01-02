// Enter while an input method makes a word belongs to it.
import { expect, it } from 'vitest';
import { promptBox } from '../../web/core.ts';
import { composing } from '../../web/keys.ts';

it('tells a key that belongs to an input method', () => {
  expect(composing(new KeyboardEvent('keydown', { key: 'Enter' }))).toBe(false);
  expect(composing(new KeyboardEvent('keydown', { key: 'Enter', isComposing: true }))).toBe(true);
  // (Safari: the word has just ended, only the key code tells)
  const safari = new KeyboardEvent('keydown', { key: 'Enter' });
  Object.defineProperty(safari, 'keyCode', { value: 229 });
  expect(composing(safari)).toBe(true);
  expect(composing({ nativeEvent: safari })).toBe(true);
});

it('a question with one box takes Enter only once the word is made', async () => {
  document.body.innerHTML = '<div id="modal-root"></div><div id="toasts"></div>';
  let answer: string | null | undefined;
  void promptBox('Name', { value: 'にほ' }).then((v) => (answer = v));
  const box = document.querySelector<HTMLInputElement>('.modal-body input')!;
  const enter = (isComposing: boolean) =>
    box.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', isComposing, bubbles: true }));
  enter(true);
  await new Promise((r) => setTimeout(r, 20));
  expect(answer).toBeUndefined();
  box.value = '日本';
  enter(false);
  await new Promise((r) => setTimeout(r, 20));
  expect(answer).toBe('日本');
});
