// Vector memory (shared/api/memories.ts): the project's switch and status, and the Memories sections' records.
import { implement } from '@orpc/server';
import { memories as memoriesContract, vectorMemory as vectorMemoryContract } from '../../shared/api/memories.ts';
import { agents, workflows } from '../store.ts';
import { teamOfOwner } from '../../shared/memories.ts';
import { refuse } from './refuse.ts';
import * as memories from '../memories/memories.ts';

const v = implement(vectorMemoryContract);
const m = implement(memoriesContract);

// A memory you add goes to someone who is here now (a deleted agent's memories can still be read and forgotten).
function present(owner: string): string {
  if (!memories.isOwner(owner)) refuse('Not a memory owner.');
  if (owner === memories.BRAIN_OWNER) return owner;
  const team = teamOfOwner(owner);
  if (team ? !workflows.get(team) : !agents.get(owner)) refuse('No agent or team by that id.', 404);
  return owner;
}

export const vectorMemoryRouter = v.router({
  status: v.status.handler(() => memories.vectorMemoryStatus()),
  setOn: v.setOn.handler(({ input }) => memories.setProjectMemory(input.on)),
  rebuild: v.rebuild.handler(() => memories.rebuildMemoryIndex()),
});

export const memoriesRouter = m.router({
  list: m.list.handler(({ input: { owner, ...opts } }) => memories.listMemories(owner, opts)),
  get: m.get.handler(({ input }) => memories.getMemory(input.owner, input.id)),
  add: m.add.handler(async ({ input }) => {
    const saved = await memories.saveMemory(present(input.owner), input.text, { by: 'user', category: input.category });
    return saved.record;
  }),
  edit: m.edit.handler(({ input: { owner, id, ...patch } }) => memories.editMemory(owner, id, patch)),
  forget: m.forget.handler(({ input }) => memories.forgetMemory(input.owner, input.id)),
  restore: m.restore.handler(({ input }) => memories.restoreMemory(input.owner, input.id)),
  toMemoryMd: m.toMemoryMd.handler(({ input }) => memories.moveToMemoryMd(input.owner, input.id)),
  clear: m.clear.handler(async ({ input }) => ({ count: await memories.clearMemories(input.owner) })),
});
