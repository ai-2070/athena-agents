// Giving an agent a picture of your own instead of its emoji, and taking it away again.
import { h, attempt, toast } from './core.ts';
import { readImage } from './projectlogo.ts';
import { rpc } from './client/rpc.ts';
import type { Agent } from '../shared/types.ts';

const PICTURE_MAX = 5 * 1024 * 1024; // as server/agentpicture.ts
const IMAGE_EXT = /\.(png|jpe?g|webp|gif)$/i;

/** Ask for a picture and make it the agent's. Resolves to the saved agent, or null. */
export function pickAgentPicture(a: Pick<Agent, 'id' | 'name'>): Promise<Agent | null> {
  return new Promise((resolve) => {
    const input = h('input', { type: 'file', accept: 'image/png,image/jpeg,image/webp,image/gif' });
    input.addEventListener('change', async () => {
      const file = input.files?.[0];
      if (!file) return resolve(null);
      if (!IMAGE_EXT.test(file.name)) {
        toast('Pick a picture: PNG, JPG, WebP or GIF.', 'error');
        return resolve(null);
      }
      // (a GIF is sent as it is, so it keeps moving; anything else that's big is made smaller first)
      if (/\.gif$/i.test(file.name) && file.size > PICTURE_MAX) {
        toast(`That GIF is ${(file.size / 1048576).toFixed(1)} MB; the most is ${PICTURE_MAX / 1048576} MB.`, 'error');
        return resolve(null);
      }
      let data: string;
      try {
        data = await readImage(file);
      } catch (e) {
        toast(e instanceof Error ? e.message : String(e), 'error');
        return resolve(null);
      }
      // (a shrunk picture is a PNG now, whatever it was called)
      const name = data.startsWith('data:image/png') ? file.name.replace(/\.\w+$/, '.png') : file.name;
      resolve(
        (await attempt(() => rpc.agents.setPicture({ id: a.id, name, data }), `New picture for ${a.name}`)) ?? null,
      );
    });
    input.click();
  });
}

/** Back to the emoji. Resolves to the saved agent, or null. */
export const removeAgentPicture = async (a: Pick<Agent, 'id'>): Promise<Agent | null> =>
  (await attempt(() => rpc.agents.removePicture({ id: a.id }))) ?? null;
