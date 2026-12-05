// Finding memories: the best by meaning (exact cosine) and the best by words (FTS5), merged by rank (RRF), with a
// gentle preference for recent facts and decisions. Without the model: words only. Without the index: words, over
// the records themselves.
import { activeProject } from '../store.ts';
import { embed } from './embed.ts';
import { isLive, readRecords } from './records.ts';
import { indexFailed, keywordSearch, openIndex, queryWords, vectorSearch } from './sqlite.ts';
import type { MemoryRecord } from '../../shared/types.ts';

export interface MemoryHit {
  record: MemoryRecord;
  score: number;
  /** cosine similarity, when it was found by meaning */
  similarity?: number;
}

export interface SearchOptions {
  pid?: string;
  limit?: number;
  /** how long the model may take for the query (recall: 3 s) */
  ms?: number;
  /** the least cosine similarity a meaning-only match needs */
  minSimilarity?: number;
}

const CANDIDATES = 20;
const RRF_K = 60;
const HALF_LIFE_MS = 90 * 24 * 3600_000;

/** The live memories of these owners that fit the query best, best first. */
export async function searchMemories(owners: string[], query: string, opts: SearchOptions = {}): Promise<MemoryHit[]> {
  const pid = opts.pid || activeProject().id;
  const limit = opts.limit ?? 5;
  const live = new Map<string, MemoryRecord>();
  for (const owner of new Set(owners)) for (const r of readRecords(owner, pid)) if (isLive(r)) live.set(r.id, r);
  if (!live.size || !query.trim()) return [];
  const index = await openIndex(pid);
  if (!index) return wordMatch([...live.values()], query, limit);
  const ownerList = [...new Set(owners)];
  const vector = (await embed([query], 'query', opts.ms ?? 3000))?.[0];
  let byMeaning: { id: string; score: number }[];
  let byWords: { id: string; score: number }[];
  try {
    byMeaning = vector
      ? vectorSearch(index, ownerList, vector, CANDIDATES).filter((h) => h.score >= (opts.minSimilarity ?? 0.5))
      : [];
    byWords = keywordSearch(index, ownerList, query, CANDIDATES);
  } catch (e) {
    // closed while the model worked (the switch went off, the project is being removed), or broken: then Settings
    // says why and it opens again when next needed. Either way this search goes on over the records.
    indexFailed(index, e);
    return wordMatch([...live.values()], query, limit);
  }
  const scores = new Map<string, { score: number; similarity?: number }>();
  const add = (hits: { id: string; score: number }[], similarity: boolean) =>
    hits.forEach((h, rank) => {
      const s = scores.get(h.id) ?? { score: 0 };
      s.score += 1 / (RRF_K + rank + 1);
      if (similarity) s.similarity = h.score;
      scores.set(h.id, s);
    });
  add(byMeaning, true);
  add(byWords, false);
  const now = Date.now();
  const hits: MemoryHit[] = [];
  for (const [id, s] of scores) {
    // (checked again against the records: the index never decides whose memory something is)
    const record = live.get(id);
    if (!record) continue;
    // facts and decisions fade a little with age; preferences, procedures and people don't
    const fades = record.category === 'fact' || record.category === 'decision';
    const age = Math.max(0, now - record.updatedAt);
    const score = fades ? s.score * (0.85 + 0.15 * 2 ** (-age / HALF_LIFE_MS)) : s.score;
    hits.push({ record, score, ...(s.similarity !== undefined ? { similarity: s.similarity } : {}) });
  }
  return dedupe(hits.sort((a, b) => b.score - a.score)).slice(0, limit);
}

// The same fact under two owners (an agent's and its team's) shows once.
function dedupe(hits: MemoryHit[]): MemoryHit[] {
  const seen = new Set<string>();
  return hits.filter((h) => !seen.has(h.record.hash) && !!seen.add(h.record.hash));
}

// A query word is in a memory as a whole word; one of 4 letters or more also as the start of a word ("deploy" finds
// "deploys", "north" finds "Northwind"), but "go" never finds "google".
function hasWord(tokens: string[], word: string): boolean {
  return tokens.some((t) => t === word || (word.length >= 4 && t.startsWith(word)));
}

/** Without the index: memories that share the query's words, most shared words first, then newest. */
export function wordMatch(records: MemoryRecord[], query: string, limit: number): MemoryHit[] {
  const words = queryWords(query);
  if (!words.length) return [];
  const hits: MemoryHit[] = [];
  for (const record of records) {
    const tokens = record.text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
    const n = words.filter((w) => hasWord(tokens, w)).length;
    if (n) hits.push({ record, score: n / words.length });
  }
  return dedupe(hits.sort((a, b) => b.score - a.score || b.record.updatedAt - a.record.updatedAt)).slice(0, limit);
}
