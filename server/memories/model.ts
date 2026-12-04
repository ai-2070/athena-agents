// The embedding model vector memory ships with (docs/internal/plans/MEM0_MEMORY_2026-11-19.md). It is never
// downloaded at run time: the desktop build and `bun run memory:model` fetch these files at this revision, check
// each against its SHA-256, and put them in <ROOT>/models/<name>/. Imports nothing, so scripts can use it too.

export const EMBED_MODEL = {
  name: 'bge-small-en-v1.5',
  repo: 'Qdrant/bge-small-en-v1.5-onnx-Q',
  revision: 'aa8f8b060edb00e03bfdd08813a2949946c8ba55',
  /** The ONNX file among the files. */
  onnx: 'model_optimized.onnx',
  dims: 384,
  /** What BGE v1.5 puts in front of a search (stored text gets nothing). */
  queryPrefix: 'Represent this sentence for searching relevant passages: ',
  /** Tokens it reads at most. */
  maxTokens: 512,
  files: {
    'config.json': '13582bcf2effc85b7bf3d3f5532e686bc1c9ce86bb009d10f0ec33cbe92299dd',
    'model_optimized.onnx': '51f1bd0addd6e859e42c2c8021a5e5461385bb676a649f4b269aa445449f2431',
    'special_tokens_map.json': '5d5b662e421ea9fac075174bb0688ee0d9431699900b90662acd44b2a350503a',
    'tokenizer.json': 'd241a60d5e8f04cc1b2b3e9ef7a4921b27bf526d9f6050ab90f9267a1f9e5c66',
    'tokenizer_config.json': '0b29c7bfc889e53b36d9dd3e686dd4300f6525110eaa98c76a5dafceb2029f53',
  } as Record<string, string>,
} as const;

/** Names the model and its size in the index, so vectors made by another model are made again. */
export const EMBED_MODEL_ID = `${EMBED_MODEL.name}@${EMBED_MODEL.revision.slice(0, 8)}/${EMBED_MODEL.dims}`;
