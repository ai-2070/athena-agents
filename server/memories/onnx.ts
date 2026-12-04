// The embedding model on its tokenizer and ONNX runtime (docs/internal/plans/MEM0_MEMORY_2026-11-19.md, Phase 0:
// fastembed padded every text to 512 tokens and used another model's prefixes). Loaded only when vector memory needs
// it; kept apart so tests can stand in for the model.
import fs from 'node:fs';
import path from 'node:path';
import { EMBED_MODEL, EMBED_MODEL_ID } from './model.ts';

export interface Embedder {
  /** names the model and its size: vectors made by another id are made again */
  id: string;
  dims: number;
  /** One normalised vector per text. A query gets the model's search instruction; stored text gets nothing. */
  embed(texts: string[], kind: 'query' | 'passage'): Promise<Float32Array[]>;
}

/** The model isn't there (a build without it, or development before `bun run memory:model`). */
export class ModelMissing extends Error {}

/** Loads the model from dir. Throws ModelMissing when its files aren't there, or the runtime's error. */
export async function loadOnnxEmbedder(dir: string): Promise<Embedder> {
  for (const name of Object.keys(EMBED_MODEL.files))
    if (!fs.existsSync(path.join(dir, name))) throw new ModelMissing(`${name} is missing from ${dir}`);
  // (native modules: a platform without a build, Windows on ARM, fails here)
  const ort = await import('onnxruntime-node');
  const { Tokenizer } = await import('@anush008/tokenizers');
  const tokenizer = Tokenizer.fromFile(path.join(dir, 'tokenizer.json'));
  tokenizer.setTruncation(EMBED_MODEL.maxTokens);
  // two threads: agents run next to it
  const session = await ort.InferenceSession.create(path.join(dir, EMBED_MODEL.onnx), {
    executionProviders: ['cpu'],
    graphOptimizationLevel: 'all',
    intraOpNumThreads: 2,
    interOpNumThreads: 1,
  });
  // one batch at a time through the session
  let queue: Promise<unknown> = Promise.resolve();
  const batch = async (texts: string[]): Promise<Float32Array[]> => {
    const encoded = await Promise.all(texts.map((t) => tokenizer.encode(t)));
    // padded to the longest text of this batch, not to 512 tokens
    const len = Math.max(1, ...encoded.map((e) => e.getIds().length));
    const n = texts.length;
    const ids = new BigInt64Array(n * len);
    const mask = new BigInt64Array(n * len);
    const types = new BigInt64Array(n * len);
    encoded.forEach((e, r) => {
      const at = r * len;
      e.getIds().forEach((v, c) => {
        ids[at + c] = BigInt(v);
        mask[at + c] = 1n;
      });
      e.getTypeIds().forEach((v, c) => {
        types[at + c] = BigInt(v);
      });
    });
    const tensor = (data: BigInt64Array) => new ort.Tensor('int64', data, [n, len]);
    const out = await session.run({
      input_ids: tensor(ids),
      attention_mask: tensor(mask),
      token_type_ids: tensor(types),
    });
    const hidden = out.last_hidden_state;
    const data = hidden?.data;
    if (!hidden || !(data instanceof Float32Array)) throw new Error('The model gave no embeddings.');
    const [, seq, dims] = hidden.dims;
    // BGE: the first token's vector (CLS), normalised
    return Array.from({ length: n }, (_, r) => normalise(data.slice(r * seq * dims, r * seq * dims + dims)));
  };
  return {
    id: EMBED_MODEL_ID,
    dims: EMBED_MODEL.dims,
    embed(texts, kind) {
      const input = kind === 'query' ? texts.map((t) => EMBED_MODEL.queryPrefix + t) : texts;
      const next = queue.then(() => batch(input));
      queue = next.catch(() => {});
      return next;
    },
  };
}

function normalise(v: Float32Array): Float32Array {
  let sum = 0;
  for (const x of v) sum += x * x;
  const norm = Math.sqrt(sum) || 1;
  for (let i = 0; i < v.length; i++) v[i] /= norm;
  return v;
}
