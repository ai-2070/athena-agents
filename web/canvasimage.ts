// Pictures drawn on a canvas (the Station's desk monitors): each loaded once and kept. A canvas is drawn again
// many times a second, so a picture that is still loading keeps one callback per thing waiting for it (the last
// one it gave), not one per draw, and a picture that won't load is given up on.
interface Entry {
  img: HTMLImageElement;
  failed: boolean;
  waiting: Map<unknown, () => void>;
}
const images = new Map<string, Entry>();

/** The picture at src once it has loaded, or null (still loading, or it won't load). onLoad runs once when it
 *  arrives, so `owner` can be drawn again; asking again for the same owner replaces its onLoad. */
export function canvasImage(src: string, owner: unknown, onLoad?: () => void): HTMLImageElement | null {
  let e = images.get(src);
  if (!e) {
    const entry: Entry = { img: new Image(), failed: false, waiting: new Map() };
    entry.img.addEventListener('load', () => {
      const waiting = [...entry.waiting.values()];
      entry.waiting.clear();
      for (const f of waiting) f();
    });
    entry.img.addEventListener('error', () => {
      entry.failed = true;
      entry.waiting.clear();
    });
    entry.img.src = src;
    images.set(src, entry);
    e = entry;
  }
  if (e.failed) return null;
  if (e.img.complete && e.img.naturalWidth) return e.img;
  if (onLoad) e.waiting.set(owner, onLoad);
  return null;
}

/** How many draws wait for the picture at src (for tests). */
export const waitingFor = (src: string): number => images.get(src)?.waiting.size ?? 0;
