// Vector memory's limits and names both sides use (server/memories/, web/memories.tsx).
import type { Agent, MemoryCategory } from './types.ts';

/** The most one memory may hold, in UTF-16 code units (what `.length` and a text box's maxLength count). */
export const MEMORY_TEXT_MAX = 500;

export const MEMORY_CATEGORIES: readonly MemoryCategory[] = [
  'preference',
  'fact',
  'decision',
  'procedure',
  'person',
  'other',
];

export const isMemoryCategory = (v: unknown): v is MemoryCategory =>
  typeof v === 'string' && (MEMORY_CATEGORIES as readonly string[]).includes(v);

/** A team's memories go by this owner (an agent's by its id, the Brain's by "brain"). */
export const teamOwner = (teamId: string): string => `team:${teamId}`;
/** The team id of a team's owner, or null. */
export const teamOfOwner = (owner: string): string | null => (owner.startsWith('team:') ? owner.slice(5) : null);

/** Hermes and OpenClaw bring their own memory: they start at Off until you pick Auto. */
export const agentMemoryMode = (agent: Pick<Agent, 'engine' | 'vectorMemory'>): 'auto' | 'off' =>
  agent.vectorMemory ?? (agent.engine === 'hermes' || agent.engine === 'openclaw' ? 'off' : 'auto');
