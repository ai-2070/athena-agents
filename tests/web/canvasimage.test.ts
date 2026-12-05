// Pictures for the Station's desk monitors: a monitor drawn again many times while one loads keeps one callback, a
// loaded one comes back at once, and one that won't load is given up on.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { canvasImage, kept, waitingFor } from '../../web/canvasimage.ts';

class FakeImage extends EventTarget {
  static made: FakeImage[] = [];
  src = '';
  complete = false;
  naturalWidth = 0;
  constructor() {
    super();
    FakeImage.made.push(this);
  }
  arrive() {
    this.complete = true;
    this.naturalWidth = 10;
    this.dispatchEvent(new Event('load'));
  }
  fail() {
    this.complete = true;
    this.dispatchEvent(new Event('error'));
  }
}

beforeEach(() => {
  FakeImage.made = [];
  vi.stubGlobal('Image', FakeImage);
});
afterEach(() => vi.unstubAllGlobals());

describe('canvasImage()', () => {
  it('keeps one callback per desk while it loads, and calls each once when it arrives', () => {
    const deskA = {};
    const deskB = {};
    let a = 0;
    let b = 0;
    for (let i = 0; i < 50; i++) expect(canvasImage('/one.png', deskA, () => a++)).toBeNull();
    canvasImage('/one.png', deskB, () => b++);
    expect(waitingFor('/one.png')).toBe(2);
    expect(FakeImage.made).toHaveLength(1);
    FakeImage.made[0].arrive();
    expect([a, b]).toEqual([1, 1]);
    expect(waitingFor('/one.png')).toBe(0);
    // now it is there at once, and nothing waits
    expect(canvasImage('/one.png', deskA, () => a++)).toBe(FakeImage.made[0]);
    expect(waitingFor('/one.png')).toBe(0);
  });

  it('gives up on a picture that will not load', () => {
    const desk = {};
    let called = 0;
    canvasImage('/gone.png', desk, () => called++);
    FakeImage.made[0].fail();
    expect(waitingFor('/gone.png')).toBe(0);
    for (let i = 0; i < 50; i++) expect(canvasImage('/gone.png', desk, () => called++)).toBeNull();
    expect(waitingFor('/gone.png')).toBe(0);
    expect(called).toBe(0);
    expect(FakeImage.made).toHaveLength(1);
  });

  it('lets an older version of a picture go when a new one is asked for', () => {
    const desk = {};
    canvasImage('/api/agents/a1/picture?v=1', desk);
    canvasImage('/api/agents/a2/picture?v=1', desk);
    canvasImage('/api/agents/a1/picture?v=2', desk);
    expect(kept('/api/agents/a1/picture?v=1')).toBe(false);
    expect(kept('/api/agents/a1/picture?v=2')).toBe(true);
    // another agent's stays
    expect(kept('/api/agents/a2/picture?v=1')).toBe(true);
  });
});
