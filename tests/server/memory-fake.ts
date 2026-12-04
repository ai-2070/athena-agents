// A stand-in for vector memory's model (server/memories/onnx.ts): each word (lightly stemmed) lands on a fixed place
// in the vector, so texts sharing words are close and the same words in another order are the same vector.
import type { Embedder } from '../../server/memories/onnx.ts';

export const FAKE_DIMS = 384;

export function fakeVector(text: string): Float32Array {
  const v = new Float32Array(FAKE_DIMS);
  for (const word of text.toLowerCase().match(/[a-z0-9]+/g) ?? []) {
    const stem = word.length > 4 ? word.replace(/(ing|ed|es|s)$/, '') : word;
    let h = 2166136261;
    for (const c of stem) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
    v[(h >>> 0) % FAKE_DIMS] += 1;
  }
  let sum = 0;
  for (const x of v) sum += x * x;
  const norm = Math.sqrt(sum) || 1;
  return v.map((x) => x / norm);
}

/** calls: how many batches it was asked for; fail: make the next calls throw; hold: the next call waits for it. */
export function fakeEmbedder(
  state: { calls: number; fail: boolean; hold?: Promise<void> | null } = { calls: 0, fail: false },
): Embedder {
  return {
    id: 'fake/384',
    dims: FAKE_DIMS,
    async embed(texts) {
      state.calls++;
      const hold = state.hold;
      state.hold = null;
      if (hold) await hold;
      if (state.fail) throw new Error('the fake model failed');
      return texts.map(fakeVector);
    },
  };
}
