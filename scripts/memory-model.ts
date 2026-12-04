// The embedding model vector memory uses (server/memories/model.ts): fetched once at its pinned revision, each file
// checked against its SHA-256, and kept in a cache folder between builds. The desktop build copies it into the app;
// `bun run memory:model` puts it in models/ (git-ignored) for development.
//   bun scripts/memory-model.ts            fetch it (if needed) into models/<name>/
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { EMBED_MODEL } from '../server/memories/model.ts';

const root = path.resolve(import.meta.dirname, '..');

const sha256 = (file: string): string => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');

/** The model's files, fetched into cacheDir unless they are already there and right. Gives their folder. */
export async function fetchModel(cacheDir: string): Promise<string> {
  const dir = path.join(cacheDir, `${EMBED_MODEL.name}-${EMBED_MODEL.revision.slice(0, 12)}`);
  fs.mkdirSync(dir, { recursive: true });
  for (const [name, want] of Object.entries(EMBED_MODEL.files)) {
    const file = path.join(dir, name);
    if (fs.existsSync(file) && sha256(file) === want) continue;
    const url = `https://huggingface.co/${EMBED_MODEL.repo}/resolve/${EMBED_MODEL.revision}/${name}`;
    console.log(`memory model: downloading ${name}`);
    const res = await fetch(url);
    if (!res.ok) throw new Error(`Download failed (${res.status}): ${url}`);
    const bytes = Buffer.from(await res.arrayBuffer());
    const got = crypto.createHash('sha256').update(bytes).digest('hex');
    if (got !== want) throw new Error(`Checksum mismatch for ${name} (got ${got})`);
    fs.writeFileSync(`${file}.part`, bytes);
    fs.renameSync(`${file}.part`, file);
  }
  return dir;
}

/** Copies the model's files (and nothing else) into dest/<name>/. */
export function copyModel(from: string, dest: string): string {
  const out = path.join(dest, EMBED_MODEL.name);
  fs.rmSync(out, { recursive: true, force: true });
  fs.mkdirSync(out, { recursive: true });
  for (const name of Object.keys(EMBED_MODEL.files)) fs.copyFileSync(path.join(from, name), path.join(out, name));
  return out;
}

if (import.meta.main) {
  const cached = await fetchModel(path.join(root, 'src-tauri', '.cache', 'models'));
  const out = copyModel(cached, path.join(root, 'models'));
  console.log(`memory model: ready in ${path.relative(root, out)}`);
}
