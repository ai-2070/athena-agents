// Vector memory's tools for agents (the "vector-memory" group): offered only while vector memory is on for the run
// (vectorMemoryOn). The MCP bridge gives them to the CLI engines; Eve gets them directly. Agents can't forget
// memories: only you can, on the page.
import { workflows } from '../store.ts';
import { MEMORY_CATEGORIES, teamOwner } from '../../shared/memories.ts';
import { memoryLine, readableOwners, recallMemories, saveMemory, teamsOf, vectorMemoryOn } from './memories.ts';
import type { JSONSchema, ToolDef, ToolResult } from '../tools.ts';

const str = (description: string): JSONSchema => ({ type: 'string', description });
const refuse = (text: string): ToolResult => ({ text, isError: true });

/** The team a memory is kept for: the one named, or the only one the agent is in. */
function teamFor(agentId: string, named: unknown): { id: string; name: string } | string {
  const mine = teamsOf(agentId)
    .map((id) => workflows.get(id))
    .filter((t) => !!t);
  if (!mine.length) return 'You are not in a team, so there is no team memory to keep this in.';
  const want = String(named ?? '')
    .trim()
    .toLowerCase();
  if (!want) {
    if (mine.length === 1) return { id: mine[0].id, name: mine[0].name };
    return `You are in ${mine.length} teams: say which in "team" (${mine.map((t) => t.name).join(', ')}).`;
  }
  const t = mine.find((x) => x.id.toLowerCase() === want || x.name.toLowerCase() === want);
  return t ? { id: t.id, name: t.name } : `You are not in a team called "${String(named)}".`;
}

export function vectorMemoryTools(): ToolDef[] {
  return [
    {
      name: 'memory_search',
      group: 'vector-memory',
      risk: 'none',
      description:
        'Search what you remember from earlier chats, by meaning and by words: preferences, facts, decisions, how things are done, people. Your teams’ memories too.',
      parameters: {
        type: 'object',
        properties: {
          query: str('What you want to know, in your own words'),
          scope: {
            type: 'string',
            enum: ['own', 'team', 'all'],
            description: 'own: yours; team: your teams’; all (default): both',
          },
          limit: { type: 'number', description: 'How many, 1-20 (default 8)' },
        },
        required: ['query'],
      },
      run: async ({ query, scope, limit }: { query?: string; scope?: string; limit?: number }, ctx) => {
        if (!vectorMemoryOn(ctx.agent)) return refuse('Vector memory is off for you in this project.');
        const q = String(query ?? '').trim();
        if (!q) return refuse('Say what to look for in "query".');
        const all = readableOwners(ctx.agent.id);
        const owners = scope === 'own' ? all.slice(0, 1) : scope === 'team' ? all.slice(1) : all;
        if (!owners.length) return { text: 'You are not in a team, so there are no team memories.' };
        const n = Math.min(Math.max(Math.round(Number(limit) || 8), 1), 20);
        const hits = await recallMemories(owners, q, { limit: n, ms: 10_000 });
        if (!hits.length) return { text: 'Nothing remembered about that.' };
        return {
          text: hits
            .map((h, i) => {
              const team = h.record.owner.startsWith('team:')
                ? ` (team: ${workflows.get(h.record.owner.slice(5))?.name || 'a team'})`
                : '';
              return `${i + 1}. ${memoryLine(h.record)}${team}`;
            })
            .join('\n'),
        };
      },
    },
    {
      name: 'memory_save',
      group: 'vector-memory',
      // (it only adds to your own or your team's memories; you can forget any of them on the page)
      risk: 'low',
      description:
        'Keep one fact for later chats: one self-contained sentence (who, what, when). Use it for what is worth knowing later; MEMORY.md is only for the few notes every chat needs. Never secrets.',
      parameters: {
        type: 'object',
        properties: {
          text: str('The fact, one sentence that makes sense on its own'),
          category: { type: 'string', enum: [...MEMORY_CATEGORIES], description: 'What kind of fact' },
          scope: {
            type: 'string',
            enum: ['own', 'team'],
            description: 'own (default): yours; team: for a team you are in, so its members know it too',
          },
          team: str('The team, by name, when you are in more than one'),
        },
        required: ['text'],
      },
      run: async (
        { text, category, scope, team }: { text?: string; category?: string; scope?: string; team?: string },
        ctx,
      ) => {
        if (!vectorMemoryOn(ctx.agent)) return refuse('Vector memory is off for you in this project.');
        let owner = ctx.agent.id;
        let where = 'your memory';
        if (scope === 'team') {
          const t = teamFor(ctx.agent.id, team);
          if (typeof t === 'string') return refuse(t);
          owner = teamOwner(t.id);
          where = `${t.name}’s memory`;
        }
        try {
          const saved = await saveMemory(owner, text, { by: 'agent', category, untrusted: true });
          return {
            text:
              saved.status === 'same'
                ? `Already remembered in ${where} (${saved.record.id}).`
                : `Remembered in ${where} (${saved.record.id}).`,
          };
        } catch (e) {
          return refuse(e instanceof Error ? e.message : String(e));
        }
      },
    },
  ];
}
