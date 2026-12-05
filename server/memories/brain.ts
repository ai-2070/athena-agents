// The Brain's vector memory actions (braintools.ts, the "vector_memory" tool): recall searches its own memories, an
// agent's, a team's or everyone's (it oversees them); save_memory keeps one fact, its own or for an agent or a team.
import { agents, workflows } from '../store.ts';
import { teamOwner } from '../../shared/memories.ts';
import { BRAIN_OWNER, listOwners } from './records.ts';
import { memoryLine, ownerName, projectMemoryOn, recallMemories, saveMemory } from './memories.ts';
import type { BrainDone } from '../../shared/types.ts';

type Args = Record<string, unknown>;

/** An agent's or a team's owner, by id or name; null when there's no such one. */
function ownerOf(kind: 'agent' | 'team', ref: unknown): string | null {
  const want = String(ref ?? '').trim();
  if (!want) return null;
  const low = want.toLowerCase();
  if (kind === 'team') {
    const t = workflows.get(want) || workflows.list().find((x) => x.name.toLowerCase() === low);
    return t ? teamOwner(t.id) : null;
  }
  const a = agents.get(want) || agents.list().find((x) => x.name.toLowerCase() === low);
  return a ? a.id : null;
}

/** recall: {"query","owner?"}. owner: an agent's or team's id or name, "all", or left out for the Brain's own. */
export async function brainRecall(args: Args): Promise<{ text: string; isError?: boolean }> {
  const query = String(args.query ?? args.text ?? '').trim();
  if (!query) return { text: 'Say what to look for in "query".', isError: true };
  const ref = String(args.owner ?? '').trim();
  let owners: string[];
  if (!ref || ref.toLowerCase() === 'brain') owners = [BRAIN_OWNER];
  else if (ref.toLowerCase() === 'all') owners = listOwners();
  else {
    const owner = ownerOf('agent', ref) ?? ownerOf('team', ref.replace(/^team:/, ''));
    if (!owner) return { text: `No agent or team "${ref}".`, isError: true };
    owners = [owner];
  }
  const hits = await recallMemories(owners, query, { limit: 10, ms: 10_000 });
  if (!hits.length) return { text: 'Nothing remembered about that.' };
  return {
    text: hits
      .map(
        (h, i) =>
          `${i + 1}. ${memoryLine(h.record)}${owners.length > 1 || owners[0] !== BRAIN_OWNER ? ` — ${ownerName(h.record.owner)}` : ''}`,
      )
      .join('\n'),
  };
}

/** save_memory: {"text","category?","to?":"agent"|"team","id?"}. Without "to": the Brain's own. */
export async function brainSaveMemory(args: Args): Promise<BrainDone> {
  // (checked here too: the switch can go off while a Brain turn that was offered the tool is still going)
  if (!projectMemoryOn()) throw new Error('vector memory is off in this project');
  const to = String(args.to ?? '').toLowerCase();
  let owner = BRAIN_OWNER;
  if (to && to !== 'brain') {
    if (to !== 'agent' && to !== 'team') throw new Error('"to" is agent or team (or leave it out for your own)');
    const found = ownerOf(to, args.id);
    if (!found) throw new Error(`no ${to} "${String(args.id ?? '')}"`);
    owner = found;
  }
  const saved = await saveMemory(owner, args.text ?? args.content, {
    by: 'brain',
    category: typeof args.category === 'string' ? args.category : undefined,
    untrusted: true,
  });
  const whose = owner === BRAIN_OWNER ? 'my memory' : `${ownerName(owner)}’s memory`;
  return {
    kind: 'memory',
    text: `${saved.status === 'same' ? 'Already remembered' : 'Remembered'} in ${whose}: ${saved.record.text.slice(0, 120)}`,
    ...(owner !== BRAIN_OWNER && !owner.startsWith('team:') ? { agentId: owner } : {}),
  };
}
