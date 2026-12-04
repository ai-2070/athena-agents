// Vector memory without its model (a build without it, Windows on ARM, development before `bun run memory:model`):
// it still keeps memories and finds them by their words, and Settings says why.
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const { setActiveProject } = await import('../../server/store.ts');
const { createProject } = await import('../../server/projects.ts');
const { newAgent } = await import('../../server/library.ts');
const memories = await import('../../server/memories/memories.ts');

const project = await createProject({
  name: 'Keyword memory',
  mode: 'new',
  folder: path.join(os.homedir(), 'vector-memory-projects', 'keyword'),
});
setActiveProject(project.id);

describe('vector memory without the model', () => {
  it('keeps and finds memories by their words, and says why', async () => {
    await memories.setProjectMemory(true);
    const a = newAgent({ name: 'Wordy' });
    await memories.saveMemory(a.id, 'The invoices go out on the first Monday.', { by: 'agent', category: 'procedure' });
    await memories.saveMemory(a.id, 'The user drinks green tea.', { by: 'agent' });
    const hits = await memories.recallMemories([a.id], 'when do invoices go out?');
    expect(hits.map((h) => h.record.text)).toEqual(['The invoices go out on the first Monday.']);
    expect(hits[0].similarity).toBeUndefined();
    const status = await memories.vectorMemoryStatus();
    expect(status.embedder).toMatchObject({ ready: false, reason: expect.stringMatching(/isn’t installed/) });
    expect(status.index).toMatchObject({ ready: true, rows: 2 });
    expect(status.owners).toEqual([{ owner: a.id, name: 'Wordy', live: 2 }]);
  });
});
