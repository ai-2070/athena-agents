/** Enter, Escape and the arrows belong to the input method while it makes a word (Japanese, Chinese, Korean…): the
 *  Enter that picks the word must not also send or save. Safari ends the word just before that Enter's keydown, and
 *  tells it apart only by its key code, 229. */
export const composing = (e: KeyboardEvent | { nativeEvent: KeyboardEvent }): boolean => {
  const key = 'nativeEvent' in e ? e.nativeEvent : e;
  return key.isComposing || key.keyCode === 229;
};
