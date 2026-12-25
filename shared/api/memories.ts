// Vector memory (server/api/memories.ts): the project's switch and status, and each owner's memories (an agent's
// id, "team:<team id>" or "brain"). The owners' routes are also answered under /api/p/<project> for a project that
// isn't open; the switch, status and index are the open project's only.
import { oc, type } from '@orpc/contract';
import { openapi } from '@orpc/openapi';
import { z } from 'zod';
import type { MemoryListing, MemoryRecord, VectorMemoryStatus } from '../types.ts';

const owner = z.string({ error: 'Say whose memories: an agent, team:<team id> or brain.' });
const oneMemory = z.object({ owner, id: z.string({ error: 'Say which memory.' }) });
const category = z.enum(['preference', 'fact', 'decision', 'procedure', 'person', 'other'], {
  error: 'The kind is one of: preference, fact, decision, procedure, person, other.',
});

export const vectorMemory = {
  /** On or off, the model, the index, and whose memories there are. */
  status: oc.meta(openapi({ method: 'GET', path: '/vector-memory' })).output(type<VectorMemoryStatus>()),
  /** The project's switch. */
  setOn: oc
    .meta(openapi({ method: 'PUT', path: '/vector-memory' }))
    .input(z.object({ on: z.boolean({ error: 'on must be true or false.' }) }))
    .output(type<VectorMemoryStatus>()),
  /** Makes the search index again from the memories. */
  rebuild: oc.meta(openapi({ method: 'POST', path: '/vector-memory/index' })).output(type<VectorMemoryStatus>()),
};

export const memories = {
  /** A page of an owner's memories, newest first (show: live, replaced or forgotten ones). */
  list: oc
    .meta(openapi({ method: 'GET', path: '/memories/{owner}' }))
    .input(
      z.object({
        owner,
        query: z.string().optional(),
        offset: z.coerce.number().optional(),
        limit: z.coerce.number().optional(),
        show: z.enum(['live', 'replaced', 'removed']).optional(),
      }),
    )
    .output(type<MemoryListing>()),
  /** One memory (a chat's "Used 3 memories" opens them). */
  get: oc
    .meta(openapi({ method: 'GET', path: '/memories/{owner}/{id}' }))
    .input(oneMemory)
    .output(type<MemoryRecord>()),
  /** One fact you want kept. */
  add: oc
    .meta(openapi({ method: 'POST', path: '/memories/{owner}' }))
    .input(z.object({ owner, text: z.string({ error: 'Write the memory as text.' }), category: category.optional() }))
    .output(type<MemoryRecord>()),
  edit: oc
    .meta(openapi({ method: 'PUT', path: '/memories/{owner}/{id}' }))
    .input(
      oneMemory.extend({
        text: z.string({ error: 'Write the memory as text.' }).optional(),
        category: category.optional(),
      }),
    )
    .output(type<MemoryRecord>()),
  /** Forgotten memories are kept 30 days, so they can be restored. */
  forget: oc
    .meta(openapi({ method: 'POST', path: '/memories/{owner}/{id}/forget' }))
    .input(oneMemory)
    .output(type<MemoryRecord>()),
  /** Adds it to the owner's MEMORY.md (in every chat) and forgets it here. Agents and the Brain only. */
  toMemoryMd: oc
    .meta(openapi({ method: 'POST', path: '/memories/{owner}/{id}/to-memory-md' }))
    .input(oneMemory)
    .output(type<MemoryRecord>()),
  /** Brings back a forgotten or replaced memory. */
  restore: oc
    .meta(openapi({ method: 'POST', path: '/memories/{owner}/{id}/restore' }))
    .input(oneMemory)
    .output(type<MemoryRecord>()),
  /** Forgets all of an owner's memories (each can be restored for 30 days). */
  clear: oc
    .meta(openapi({ method: 'POST', path: '/memories/{owner}/clear' }))
    .input(z.object({ owner }))
    .output(type<{ count: number }>()),
};
