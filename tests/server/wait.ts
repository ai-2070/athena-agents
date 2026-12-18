// Waiting in tests. A file's first agent run also starts the Eve worker, which can take over 15 seconds on a busy
// Windows runner, so waits are generous: they end as soon as the check passes, and only a real failure takes long.
import type http from 'node:http';

/** Resolves once `ok` passes; fails, naming the check, when it doesn't in time (within the tests' 60 s timeout). */
export async function until(ok: () => boolean | Promise<boolean>, ms = 45_000): Promise<void> {
  const end = Date.now() + ms;
  while (!(await ok())) {
    if (Date.now() > end) throw new Error(`timed out after ${ms / 1000} s waiting for ${ok}`);
    await new Promise((r) => setTimeout(r, 20));
  }
}

/** Closes a fake model's server, dropping requests a failed or stopped test left open (close() would wait for them). */
export function closeServer(server: http.Server): Promise<void> {
  return new Promise((r) => {
    server.close(() => r());
    server.closeAllConnections();
  });
}
