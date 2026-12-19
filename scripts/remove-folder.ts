// Deletes a throwaway folder, waiting for Windows to let go of it. A file that was just closed, or whose process just
// stopped, can stay locked for a moment, and Bun 1.5 ignores the maxRetries of node:fs's rm there.
import fs from 'node:fs';

/** Tries again for up to `ms`, then throws why the folder can't be deleted. */
export async function removeFolder(dir: string, ms = 5000): Promise<void> {
  const until = Date.now() + ms;
  for (;;) {
    try {
      fs.rmSync(dir, { recursive: true, force: true });
      return;
    } catch (e) {
      if (Date.now() >= until) throw e;
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
}
