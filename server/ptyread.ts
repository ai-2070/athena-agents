// node-pty reads a terminal's output with tty.ReadStream on its own (non-blocking) side of the terminal. Under Bun
// on macOS and Linux, the first read there says "try again" (EAGAIN) and Bun's stream closes the terminal over it,
// so the program never starts (its helper waits forever for the side that was closed). This reader waits and reads
// again instead. Node reads it fine, and Windows uses ConPTY: there node-pty is left as it is.
import fs from 'node:fs';
import tty from 'node:tty';
import { Readable } from 'node:stream';

// how long to wait before reading again while nothing comes: short after output, up to MAX_WAIT when quiet
const MIN_WAIT = 4;
const MAX_WAIT = 32;

/** Reads a non-blocking file descriptor, trying again a moment later when it has nothing yet. */
export class RetryingFdReader extends Readable {
  private readonly fd: number;
  private readonly chunk = Buffer.alloc(64 * 1024);
  private wait = MIN_WAIT;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private reading = false;
  // a read is under way: the descriptor is closed once it comes back, never under it (its number could be reused)
  private busy = false;
  private closeLater: (() => void) | undefined;

  constructor(fd: number) {
    super();
    this.fd = fd;
  }

  override _read(): void {
    if (!this.reading) this.pull();
  }

  private pull(): void {
    this.reading = true;
    this.busy = true;
    fs.read(this.fd, this.chunk, 0, this.chunk.length, null, (err, n) => {
      this.busy = false;
      if (this.destroyed) return void this.closeLater?.();
      if (err) {
        const code = (err as NodeJS.ErrnoException).code;
        if (code === 'EAGAIN' || code === 'EWOULDBLOCK') {
          this.timer = setTimeout(() => this.pull(), this.wait);
          this.wait = Math.min(this.wait * 2, MAX_WAIT);
          return;
        }
        // (EIO when the program has ended: node-pty takes that as the terminal closing)
        this.reading = false;
        this.destroy(err);
        return;
      }
      if (!n) {
        this.reading = false;
        this.push(null);
        return;
      }
      this.wait = MIN_WAIT;
      if (this.push(Buffer.from(this.chunk.subarray(0, n)))) this.pull();
      else this.reading = false;
    });
  }

  // tty.ReadStream closed the terminal's descriptor when it was destroyed, and node-pty counts on that: nothing else
  // closes it, so without this every terminal would keep one open until the server stops
  override _destroy(err: Error | null, done: (err: Error | null) => void): void {
    clearTimeout(this.timer);
    const close = () => fs.close(this.fd, () => done(err));
    if (this.busy) this.closeLater = close;
    else close();
  }
}

const needed = (): boolean => !!process.versions.bun && process.platform !== 'win32';

/** Runs node-pty's spawn (synchronous) with the reader above in place of tty.ReadStream, when the runtime needs it
 *  (or `force`). tty.ReadStream is put back straight after, so nothing else sees the swap. */
export function withPtyReader<T>(spawn: () => T, force = false): T {
  if (!force && !needed()) return spawn();
  const ttyModule = tty as unknown as { ReadStream: unknown };
  const original = ttyModule.ReadStream;
  ttyModule.ReadStream = RetryingFdReader;
  try {
    return spawn();
  } finally {
    ttyModule.ReadStream = original;
  }
}
