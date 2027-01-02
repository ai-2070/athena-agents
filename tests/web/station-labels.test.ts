import { describe, expect, it } from 'vitest';
import {
  cardScale,
  cardSide,
  chipsShown,
  fitFrame,
  labelRank,
  mapMargins,
  spreadLabels,
  withEaves,
} from '../../web/views/stationlabels.ts';
import type { LabelBox, Shift } from '../../web/views/stationlabels.ts';

const box = (key: string, x: number, y: number, rank = 1, w = 100, h = 24): LabelBox => ({ key, x, y, w, h, rank });

/** The labels that still cover each other once moved. */
function covering(boxes: LabelBox[], moved: ReadonlyMap<string, Shift>): string[] {
  const at = boxes.map((b) => ({ ...b, x: b.x + moved.get(b.key)!.dx, y: b.y + moved.get(b.key)!.dy }));
  return at.flatMap((a, i) =>
    at
      .slice(i + 1)
      .filter((b) => a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y)
      .map((b) => `${a.key}/${b.key}`),
  );
}

describe('spreading the map labels', () => {
  it('leaves labels that are already apart where they are', () => {
    const boxes = [box('a', 0, 0), box('b', 200, 0), box('c', 0, 100)];
    expect([...spreadLabels(boxes).values()]).toEqual([0, 1, 2].map(() => ({ dx: 0, dy: 0 })));
  });

  it('moves a pile apart so none covers another, the Brain staying put', () => {
    const boxes = [
      box('brain', 40, 40, labelRank('brain'), 300, 36),
      box('a', 40, 40),
      box('b', 60, 48),
      box('c', 90, 44),
      box('card', 30, 20, labelRank('branch'), 230, 120),
    ];
    const moved = spreadLabels(boxes);
    expect(covering(boxes, moved)).toEqual([]);
    expect(moved.get('brain')).toEqual({ dx: 0, dy: 0 });
  });

  it('nudges a chip up or down rather than far sideways', () => {
    const moved = spreadLabels([box('a', 0, 100), box('b', 10, 90)]);
    expect(moved.get('b')).toEqual({ dx: 0, dy: -18 });
  });

  it('keeps a spot it already had while it is still about as good', () => {
    const boxes = [box('a', 0, 100), box('b', 10, 100)];
    const below = { dx: 0, dy: 28 };
    expect(spreadLabels(boxes).get('b')).not.toEqual(below);
    expect(spreadLabels(boxes, new Map([['b', below]])).get('b')).toEqual(below);
    // (and drops it once it has room at home again)
    const apart = [box('a', 0, 100), box('b', 300, 100)];
    expect(spreadLabels(apart, new Map([['b', below]])).get('b')).toEqual({ dx: 0, dy: 0 });
  });

  it('separates a big crowd', () => {
    const boxes = Array.from({ length: 40 }, (_, i) => box(`n${i}`, (i % 5) * 30, (i % 7) * 9, 1, 150, 27));
    expect(covering(boxes, spreadLabels(boxes))).toEqual([]);
  });
});

describe("a card's gable", () => {
  it("counts as part of the card, at the card's size", () => {
    expect(withEaves(100, 50, 200, 80, 1)).toEqual({ x: 100, y: 50, w: 200, h: 80 });
    expect(withEaves(100, 50, 200, 80, 0.5, { top: 26, side: 10 })).toEqual({ x: 95, y: 37, w: 210, h: 93 });
  });

  it('keeps other labels off it', () => {
    const chip = { key: 'chip', x: 120, y: 30, w: 60, h: 15, rank: 1 };
    const card = { x: 100, y: 50, w: 200, h: 80 };
    const bare = spreadLabels([chip, { key: 'card', ...card, rank: 2 }]);
    expect(bare.get('card')).toEqual({ dx: 0, dy: 0 });
    const roofed = { key: 'card', ...withEaves(card.x, card.y, card.w, card.h, 1, { top: 26, side: 10 }), rank: 2 };
    const moved = spreadLabels([chip, roofed]).get('card')!;
    expect(roofed.y + moved.dy >= chip.y + chip.h || roofed.x + moved.dx >= chip.x + chip.w).toBe(true);
  });

  it('is kept on screen with its card', () => {
    const at = { u: 0, v: 0, w: 200, h: 100, card: true, rank: 2 };
    const area = { width: 400, height: 110 };
    const o = { minScale: 1, maxScale: 40, narrow: false };
    expect(fitFrame([{ ...at, eaves: { top: 26, side: 10 } }], area, o).scale).toBeLessThan(
      fitFrame([at], area, o).scale,
    );
  });
});

describe('framing the whole station', () => {
  const area = { width: 1000, height: 600 };
  const limits = { minScale: 3, maxScale: 20, narrow: false };

  it('zooms until the map fills the free space, centred on its middle', () => {
    const f = fitFrame(
      [
        { u: -10, v: 0 },
        { u: 90, v: 20 },
      ],
      area,
      limits,
    );
    expect(f.scale).toBeCloseTo(10, 2);
    expect(f.u).toBeCloseTo(40, 3);
    expect(f.v).toBeCloseTo(10, 3);
  });

  it('keeps the labels on screen too', () => {
    const f = fitFrame(
      [
        { u: -25, v: 0, w: 200, h: 100, ax: 1 },
        { u: 25, v: 0, w: 200, h: 100, ax: 0 },
      ],
      area,
      limits,
    );
    expect(f.scale * 50 + 400).toBeLessThanOrEqual(1000.5);
    expect(f.scale).toBeGreaterThan(11.9);
    expect(f.u).toBeCloseTo(0, 3);
  });

  it('allows for the room labels take when they move apart', () => {
    const chips = [0, 1, 2].map(() => ({ u: 0, v: 0, w: 100, h: 24, rank: 1 }));
    const f = fitFrame([{ u: 0, v: -20 }, ...chips], { width: 1000, height: 400 }, limits);
    expect(f.scale).toBeLessThan(19);
    expect(f.scale * 20).toBeLessThan(400);
  });

  it('never goes past its limits', () => {
    expect(fitFrame([{ u: 0, v: 0 }], area, limits).scale).toBe(20);
    const huge = [
      { u: -1000, v: 0 },
      { u: 1000, v: 0 },
    ];
    expect(fitFrame(huge, area, limits).scale).toBe(3);
    expect(fitFrame([], area, limits)).toEqual({ scale: 20, u: 0, v: 0 });
  });

  it('sizes cards with the map, and keeps them readable on a phone', () => {
    expect(cardScale(20, false)).toBe(1.1);
    expect(cardScale(4, false)).toBe(0.5);
    expect(cardScale(4, true)).toBe(0.8);
  });

  it('leaves the agents names off a phone map drawn too small for them', () => {
    expect(chipsShown(4, false)).toBe(true);
    expect(chipsShown(4, true)).toBe(false);
    // the whole map on a phone: names come with one tap on Zoom in, or for the team that is open
    expect(chipsShown(11, true)).toBe(false);
    expect(chipsShown(11 * 1.3, true)).toBe(true);
    expect(chipsShown(4, true, true)).toBe(true);
  });

  it('pins a card on the side away from its platform', () => {
    expect(cardSide(-100, 10)).toEqual({ ax: 1, ay: 0.5 });
    expect(cardSide(100, 10)).toEqual({ ax: 0, ay: 0.5 });
    expect(cardSide(5, -100)).toEqual({ ax: 0.5, ay: 1 });
    expect(cardSide(5, 100)).toEqual({ ax: 0.5, ay: 0 });
  });

  it('leaves room for the top bar, and on a phone for the live log', () => {
    expect(mapMargins(1400).top).toBeGreaterThanOrEqual(100);
    expect(mapMargins(390).bottom).toBeGreaterThan(mapMargins(1400).bottom);
  });
});
