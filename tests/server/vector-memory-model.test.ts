// Vector memory with the real model (bun run memory:model puts it in models/). Skipped without it, as in CI's test
// jobs; the desktop job's smoke test runs the model inside the bundled app instead.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { EMBED_MODEL } from '../../server/memories/model.ts';

const dir = path.resolve(import.meta.dirname, '..', '..', 'models', EMBED_MODEL.name);
const present = Object.keys(EMBED_MODEL.files).every((f) => fs.existsSync(path.join(dir, f)));

describe.skipIf(!present)('vector memory with the real model', () => {
  it('finds a memory by meaning when no word is shared', async () => {
    process.env.DASH_MEMORY_MODEL = dir;
    const { setActiveProject } = await import('../../server/store.ts');
    const { createProject } = await import('../../server/projects.ts');
    const { newAgent } = await import('../../server/library.ts');
    const memories = await import('../../server/memories/memories.ts');
    const project = await createProject({
      name: 'Model memory',
      mode: 'new',
      folder: path.join(os.homedir(), 'vector-memory-projects', 'model'),
    });
    setActiveProject(project.id);
    await memories.setProjectMemory(true);
    const a = newAgent({ name: 'Meaning' });
    await memories.saveMemory(a.id, 'The user indents code with tabs, never spaces.', { by: 'user' });
    await memories.saveMemory(a.id, 'Paris is rainy in November.', { by: 'user' });
    const hits = await memories.recallMemories([a.id], 'What whitespace style should I format files with?', {
      ms: 30_000,
    });
    expect(hits[0]?.record.text).toBe('The user indents code with tabs, never spaces.');
    expect(hits[0]?.similarity).toBeGreaterThan(0.5);
    expect(hits.some((h) => h.record.text.startsWith('Paris'))).toBe(false);
    expect((await memories.vectorMemoryStatus()).embedder).toMatchObject({ ready: true, model: EMBED_MODEL.name });
  });
});
