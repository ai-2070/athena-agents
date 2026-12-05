// Vectors for vector memory, from the model shipped in the app (onnx.ts). Loaded the first time a project with
// vector memory on needs it, never while it is off. Every call has a deadline, and after 5 failures in a row it rests
// for 2 minutes: meanwhile searches use keywords only and new memories get their vectors later (sqlite.ts).
import path from 'node:path';
import { ROOT } from '../util.ts';
import { EMBED_MODEL } from './model.ts';
import type { Embedder } from './onnx.ts';
import type { VectorMemoryStatus } from '../../shared/types.ts';

export type { Embedder };

const FAILS_MAX = 5;
const REST_MS = 2 * 60_000;
const CACHE_MAX = 2000;

/** Where the model is: the app's own copy (development: `bun run memory:model`). Tests point it elsewhere. */
export const modelDir = (): string => process.env.DASH_MEMORY_MODEL || path.join(ROOT, 'models', EMBED_MODEL.name);

let loading: Promise<Embedder> | null = null;
let loaded: Embedder | null = null;
/** why it can't load at all (no model, no build for this computer): not tried again until the app restarts */
let unavailable: string | null = null;
let fails = 0;
let restUntil = 0;
const queries = new Map<string, Float32Array>();

function load(): Promise<Embedder> {
  loading ??= import('./onnx.ts')
    .then(({ loadOnnxEmbedder }) => loadOnnxEmbedder(modelDir()))
    .then(
      (e) => {
        loaded = e;
        return e;
      },
      async (e: unknown) => {
        const { ModelMissing } = await import('./onnx.ts');
        unavailable =
          e instanceof ModelMissing
            ? 'The embedding model isn’t installed in this copy of the app.'
            : `The embedding model couldn’t load on this computer (${e instanceof Error ? e.message : String(e)}).`;
        throw e;
      },
    );
  return loading;
}

/** The embedder, if it is (or becomes) ready within ms; null when it can't be used now. */
export async function embedder(ms: number): Promise<Embedder | null> {
  if (unavailable || Date.now() < restUntil) return null;
  if (loaded) return loaded;
  return within(load(), ms).catch(() => null);
}

function within<T>(p: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return Promise.race([
    p,
    new Promise<never>((_, fail) => {
      timer = setTimeout(() => fail(new Error(`no answer within ${ms} ms`)), ms);
    }),
  ]).finally(() => clearTimeout(timer));
}

/** Vectors for texts, or null when the model can't be used now (missing, resting, too slow). */
export async function embed(texts: string[], kind: 'query' | 'passage', ms: number): Promise<Float32Array[] | null> {
  if (!texts.length) return [];
  if (Date.now() < restUntil) return null;
  const started = Date.now();
  const e = await embedder(ms);
  if (!e) return null;
  const key = kind === 'query' && texts.length === 1 ? texts[0] : null;
  const hit = key !== null ? queries.get(key) : undefined;
  if (hit) return [hit];
  try {
    const out = await within(e.embed(texts, kind), Math.max(1, ms - (Date.now() - started)));
    fails = 0;
    if (key !== null && out[0]) {
      queries.set(key, out[0]);
      if (queries.size > CACHE_MAX) queries.delete(queries.keys().next().value as string);
    }
    return out;
  } catch {
    if (++fails >= FAILS_MAX) {
      restUntil = Date.now() + REST_MS;
      fails = 0;
    }
    return null;
  }
}

/** The model's id when it is loaded (vectors in the index are checked against it). */
export const embedderId = (): string | null => loaded?.id ?? null;

/** For Settings: the model, or why searches use keywords only. Never loads it. */
export function embedderStatus(): VectorMemoryStatus['embedder'] {
  const model = EMBED_MODEL.name;
  if (unavailable) return { ready: false, model, reason: unavailable };
  if (Date.now() < restUntil)
    return { ready: false, model, reason: 'The embedding model failed several times; it rests for 2 minutes.' };
  return loaded ? { ready: true, model } : { ready: false, model };
}

/** Starts loading it (vector memory was just turned on), without waiting. */
export function warmEmbedder(): void {
  if (!loaded && !unavailable) void load().catch(() => {});
}
