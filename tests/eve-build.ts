import { spawnSync } from 'node:child_process';

/** The server's tests exercise the shipped Eve worker against their own temporary providers. */
export default function buildEve(): void {
  const built = spawnSync(process.execPath, ['scripts/build-eve.ts'], {
    stdio: 'pipe',
    encoding: 'utf8',
    windowsHide: true,
  });
  if (built.status !== 0) {
    const message = `The test Eve runtime could not build.\n${built.error || ''}\n${built.stderr}\n${built.stdout}`;
    console.error(message);
    throw new Error(message);
  }
}
