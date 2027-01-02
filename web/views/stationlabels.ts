// Where the Station's labels go and how close its camera stands: plain arithmetic on boxes (no DOM, no three.js).

/** A label as the map would draw it: its box in screen pixels. */
export interface LabelBox {
  key: string;
  x: number;
  y: number;
  w: number;
  h: number;
  /** lower ranks are placed first, so they stay put and the others make room */
  rank: number;
}
export interface Shift {
  dx: number;
  dy: number;
}

const HOME: Shift = { dx: 0, dy: 0 };

/**
 * How far to move each label so none covers another: each stays where it is if that's free, else it takes the
 * nearest free spot beside the ones already placed. `prev` is the last answer: a spot that is still nearly as good
 * is kept, so labels don't hop about while the map zooms or turns.
 */
export function spreadLabels(boxes: LabelBox[], prev: ReadonlyMap<string, Shift> = new Map(), gap = 4) {
  const out = new Map<string, Shift>();
  const placed: { x: number; y: number; w: number; h: number }[] = [];
  const order = [...boxes].sort((a, b) => a.rank - b.rank || b.y - a.y || (a.key < b.key ? -1 : 1));
  for (const b of order) {
    // (the box in the way last time is tried first: neighbouring spots are mostly blocked by the same one)
    let inWay: (typeof placed)[number] | undefined;
    const covers = (p: (typeof placed)[number], x: number, y: number) =>
      x < p.x + p.w + gap - 0.01 &&
      x + b.w + gap - 0.01 > p.x &&
      y < p.y + p.h + gap - 0.01 &&
      y + b.h + gap - 0.01 > p.y;
    const free = (x: number, y: number) => {
      if (inWay && covers(inWay, x, y)) return false;
      const hit = placed.find((p) => covers(p, x, y));
      if (hit) inWay = hit;
      return !hit;
    };
    // (moving down costs a little more: a chip belongs above its desk)
    const across = (x: number) => Math.abs(x - b.x) * 1.5;
    const upDown = (y: number) => Math.abs(y - b.y) * (y > b.y ? 1.25 : 1);
    const cost = (x: number, y: number) => across(x) + upDown(y);
    let at = HOME;
    if (!free(b.x, b.y)) {
      let best = Infinity;
      const search = (near: typeof placed) => {
        // cheapest first, so it can stop as soon as nothing further out can win
        const xs = [b.x, ...near.flatMap((p) => [p.x - b.w - gap, p.x + p.w + gap])].sort(
          (i, j) => across(i) - across(j),
        );
        const ys = [b.y, ...near.flatMap((p) => [p.y - b.h - gap, p.y + p.h + gap])].sort(
          (i, j) => upDown(i) - upDown(j),
        );
        for (const x of xs) {
          if (across(x) >= best) break;
          for (const y of ys) {
            const c = cost(x, y);
            if (c >= best) break;
            if (free(x, y)) {
              best = c;
              at = { dx: x - b.x, dy: y - b.y };
              break;
            }
          }
        }
      };
      search(
        placed.filter(
          (p) => p.x < b.x + b.w * 2.5 && p.x + p.w > b.x - b.w * 1.5 && Math.abs(p.y - b.y) < p.h + b.h * 5,
        ),
      );
      if (best === Infinity) search(placed);
      const was = prev.get(b.key);
      if (was && free(b.x + was.dx, b.y + was.dy) && cost(b.x + was.dx, b.y + was.dy) <= best + 16) at = was;
    }
    out.set(b.key, at);
    placed.push({ x: b.x + at.dx, y: b.y + at.dy, w: b.w, h: b.h });
  }
  return out;
}

/** Who makes room for whom: the Brain stays put, then the desks' chips; the cards have the most room to move. */
export const labelRank = (kind: string): number => (kind === 'brain' ? 0 : kind === 'agent' ? 1 : 2);

/** Where a card pinned by its edge sits on its anchor, from the way the anchor lies from its platform (screen px). */
export function cardSide(dx: number, dy: number): { ax: number; ay: number } {
  if (Math.abs(dx) >= Math.abs(dy) * 0.6) return { ax: dx < 0 ? 1 : 0, ay: 0.5 };
  return { ax: 0.5, ay: dy < 0 ? 1 : 0 };
}

/** Under this width the Station is a phone's: smaller cards, other margins, and it may turn the map. */
export const NARROW = 640;

/** On a phone, a map drawn smaller than this has no room for the agents' names: the cards stand for them until you zoom
 *  in, or open the team (`open`). */
export const CHIPS_FROM = 13.5;
export const chipsShown = (pxPerUnit: number, narrow: boolean, open = false): boolean =>
  !narrow || open || pxPerUnit >= CHIPS_FROM;

/** The size of a team card at a zoom (map units drawn pxPerUnit pixels wide); never too small to read on a phone. */
export const cardScale = (pxPerUnit: number, narrow: boolean): number =>
  Math.min(1.1, Math.max(narrow ? 0.8 : 0.5, (16 * pxPerUnit) / 214));

/** The part of the screen the whole map should sit in: clear of the top bar, the zoom buttons and the Brain button. */
export function mapMargins(width: number): { top: number; bottom: number; left: number; right: number } {
  // (a phone keeps the live log and the Brain button under the map)
  if (width < NARROW) return { top: 112, bottom: 180, left: 8, right: 8 };
  return { top: 112, bottom: 92, left: 32, right: 68 };
}

/** What stands out over a card: how far above it, and past each side. */
export interface Eaves {
  top: number;
  side: number;
}
/** A label's whole box, its gable included, from where its own top left corner is. */
export function withEaves(x: number, y: number, w: number, h: number, scale: number, eaves?: Eaves) {
  const top = (eaves?.top || 0) * scale;
  const side = (eaves?.side || 0) * scale;
  return { x: x - side, y: y - top, w: w + side * 2, h: h + top };
}

/** Something that must be on screen: a point on the map as the camera sees it, and the label drawn there, if any. */
export interface FitItem {
  /** map units, rightwards and upwards on screen */
  u: number;
  v: number;
  /** the label's size in pixels (at scale 1 for a card that grows with the map) */
  w?: number;
  h?: number;
  /** where the point is on the label: 0 its left or top, 1 its right or bottom */
  ax?: number;
  ay?: number;
  /** what sticks out of the label (a card's gable), in the label's own pixels */
  eaves?: Eaves;
  card?: boolean;
  /** a label that moves aside for others (as LabelBox.rank); the map's own points have none */
  rank?: number;
}

/** The closest zoom (pixels per map unit) at which every item fits in the area, with its labels moved apart as the
 *  map will move them, and the map point at its middle. */
export function fitFrame(
  items: FitItem[],
  area: { width: number; height: number },
  o: { minScale: number; maxScale: number; narrow: boolean },
): { scale: number; u: number; v: number } {
  const bounds = (s: number) => {
    let x0 = Infinity;
    let x1 = -Infinity;
    let y0 = Infinity;
    let y1 = -Infinity;
    const boxes = items.map((i, n): LabelBox => {
      const k = i.card ? cardScale(s, o.narrow) : 1;
      const w = (i.w || 0) * k;
      const h = (i.h || 0) * k;
      return {
        key: String(n),
        ...withEaves(i.u * s - (i.ax ?? 0.5) * w, -i.v * s - (i.ay ?? 0.5) * h, w, h, k, i.eaves),
        rank: i.rank ?? -1,
      };
    });
    const labels = boxes.filter((b) => b.rank >= 0 && b.w > 0);
    // (a crowd that big isn't worth working out again and again while the frame is searched for)
    const moved = labels.length > 80 ? new Map<string, Shift>() : spreadLabels(labels);
    for (const b of boxes) {
      const x = b.x + (moved.get(b.key)?.dx || 0);
      const y = b.y + (moved.get(b.key)?.dy || 0);
      x0 = Math.min(x0, x);
      x1 = Math.max(x1, x + b.w);
      y0 = Math.min(y0, y);
      y1 = Math.max(y1, y + b.h);
    }
    return { x0, x1, y0, y1 };
  };
  const fits = (s: number) => {
    const b = bounds(s);
    return b.x1 - b.x0 <= area.width && b.y1 - b.y0 <= area.height;
  };
  let scale = o.maxScale;
  if (!fits(scale)) {
    let lo = o.minScale;
    let hi = o.maxScale;
    for (let k = 0; k < 16; k++) {
      const mid = (lo + hi) / 2;
      if (fits(mid)) lo = mid;
      else hi = mid;
    }
    scale = lo;
  }
  if (!items.length) return { scale, u: 0, v: 0 };
  const b = bounds(scale);
  return { scale, u: (b.x0 + b.x1) / 2 / scale, v: -(b.y0 + b.y1) / 2 / scale };
}
