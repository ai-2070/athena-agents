// The Station's columns: where they stand, which ones sink out of the way, and how they move between the two.
import * as THREE from 'three';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  Colonnade,
  STUMP,
  capitalShare,
  easeColumn,
  rectColumns,
  ringColumns,
  riseDelay,
  rotundaSite,
  standsTall,
  sunSpot,
  teamSite,
} from '../../web/views/stationtemple.ts';
import { refreshPalette } from '../../web/views/stationpalette.ts';

beforeEach(() => refreshPalette());

describe('where columns stand', () => {
  it('puts an even number round a platform, evenly, each facing out', () => {
    for (const radius of [4.5, 7, 12]) {
      const ring = ringColumns(radius);
      expect(ring.length % 2).toBe(0);
      const apart = ring.map((c, k) => {
        const next = ring[(k + 1) % ring.length]!;
        return Math.hypot(next.x - c.x, next.z - c.z);
      });
      expect(Math.max(...apart) - Math.min(...apart)).toBeLessThan(1e-9);
      expect(apart[0]).toBeGreaterThan(1.8);
      expect(apart[0]).toBeLessThan(2.8);
      for (const c of ring) {
        expect(Math.hypot(c.x, c.z)).toBeCloseTo(radius);
        expect(c.x * c.nx + c.z * c.nz).toBeCloseTo(radius);
      }
    }
  });

  it('never leaves a small platform with fewer than eight', () => {
    expect(ringColumns(1).length).toBe(8);
  });

  it('stands one on each corner of the Bench and the rest along its sides, facing out', () => {
    const columns = rectColumns(10, 5, 2.5);
    expect(columns).toHaveLength(12);
    for (const [x, z] of [
      [-5, -2.5],
      [5, -2.5],
      [5, 2.5],
      [-5, 2.5],
    ])
      expect(columns.some((c) => Math.hypot(c.x - x!, c.z - z!) < 1e-9)).toBe(true);
    for (const c of columns) {
      expect(Math.hypot(c.nx, c.nz)).toBeCloseTo(1);
      expect(c.x * c.nx + c.z * c.nz).toBeGreaterThan(0);
    }
  });

  it('turns the same way three.js turns the platform', () => {
    const turn = -Math.PI / 4;
    const flat = rectColumns(10, 5, 2.5);
    const turned = rectColumns(10, 5, 2.5, turn);
    flat.forEach((c, k) => {
      const v = new THREE.Vector3(c.x, 0, c.z).applyAxisAngle(new THREE.Vector3(0, 1, 0), turn);
      expect(turned[k]!.x).toBeCloseTo(v.x);
      expect(turned[k]!.z).toBeCloseTo(v.z);
    });
  });
});

describe('which columns stand tall', () => {
  // (the camera stands on the side its turn points to: at 0, towards z)
  it('sinks the ones between you and the desks, and keeps the far ones up', () => {
    expect(standsTall(0, 1, 0, true)).toBe(false);
    expect(standsTall(0, -1, 0, false)).toBe(true);
    expect(standsTall(1, 0, Math.PI / 2, true)).toBe(false);
    expect(standsTall(-1, 0, Math.PI / 2, false)).toBe(true);
  });

  it('does not dither at the edge: one that stands stays a little longer', () => {
    const a = 0.08;
    expect(standsTall(Math.cos(a), Math.sin(a), 0, true)).toBe(true);
    expect(standsTall(Math.cos(a), Math.sin(a), 0, false)).toBe(false);
  });
});

describe('rising and sinking', () => {
  it('eases to its height and arrives, whatever the frame rate', () => {
    for (const dt of [1 / 144, 1 / 30, 0.15]) {
      let h = 0;
      let last = -1;
      for (let t = 0; t < 1.2; t += dt) {
        h = easeColumn(h, 1, dt);
        expect(h).toBeGreaterThanOrEqual(last);
        last = h;
      }
      expect(h).toBe(1);
    }
    expect(easeColumn(1, STUMP, 0.05)).toBeLessThan(1);
    expect(easeColumn(1, STUMP, 0.05)).toBeGreaterThan(STUMP);
  });

  it('leaves a clean drum: the capital is gone once a column has sunk, and whole when it stands', () => {
    expect(capitalShare(STUMP)).toBe(0);
    expect(capitalShare(0)).toBe(0);
    expect(capitalShare(1)).toBe(1);
    // (whole before the beam is laid on it, which starts at nine tenths)
    expect(capitalShare(0.9)).toBe(1);
    expect(capitalShare(0.4)).toBeGreaterThan(0);
    expect(capitalShare(0.4)).toBeLessThan(1);
  });

  it('starts them round the ring from both sides, within half a second', () => {
    expect(riseDelay(0, 18)).toBe(0);
    expect(riseDelay(3, 18)).toBeCloseTo(riseDelay(15, 18));
    for (let k = 0; k < 18; k++) expect(riseDelay(k, 18)).toBeLessThanOrEqual(460);
  });
});

describe('the sun in the rotunda', () => {
  it('wanders over the floor, slowly, and stays between the bowl and the columns', () => {
    let last = sunSpot(0);
    for (let t = 1; t < 700; t++) {
      const at = sunSpot(t);
      const out = Math.hypot(at.x, at.z);
      expect(out).toBeGreaterThan(2.5);
      expect(out).toBeLessThan(3.5);
      expect(Math.hypot(at.x - last.x, at.z - last.z)).toBeLessThan(0.08);
      last = at;
    }
    expect(Math.hypot(sunSpot(0).x - sunSpot(27).x, sunSpot(0).z - sunSpot(27).z)).toBeGreaterThan(0.3);
  });
});

describe('the columns on the map', () => {
  const pod = (x: number): THREE.Group => {
    const g = new THREE.Group();
    g.position.x = x;
    return g;
  };
  const drawn = (c: Colonnade): number => Math.max(...c.group.children.map((o) => (o as THREE.InstancedMesh).count));

  it('with reduced motion stand where they belong at once, and then rest', () => {
    const c = new Colonnade(false);
    c.setSites([rotundaSite(pod(0)), teamSite('a', pod(20), 6)], true);
    expect(c.update(0.3, 1 / 60)).toBe(true);
    expect(c.dome).toBe(1);
    expect(drawn(c)).toBe(ringColumns(4.5, 1.77).length + ringColumns(7.08).length);
    // nothing moved: nothing to draw again
    expect(c.update(0.3, 1 / 60)).toBe(false);
    c.dispose();
  });

  it('draws no capital on the ones that sank', () => {
    const c = new Colonnade(false);
    c.setSites([teamSite('a', pod(20), 6)], true);
    c.update(0, 1 / 60);
    const all = ringColumns(7.08);
    const tall = all.filter((k) => standsTall(k.nx, k.nz, 0, false)).length;
    const counts = c.group.children.map((o) => (o as THREE.InstancedMesh).count);
    expect(tall).toBeLessThan(all.length);
    expect(counts).toContain(all.length);
    expect(counts).toContain(tall);
    c.dispose();
  });

  it('move again when the map turns or a team is dragged', () => {
    const c = new Colonnade(false);
    const team = pod(20);
    c.setSites([teamSite('a', team, 6)], true);
    c.update(0, 1 / 60);
    expect(c.update(0, 1 / 60)).toBe(false);
    expect(c.update(Math.PI, 1 / 60)).toBe(true);
    for (let k = 0; k < 200 && c.update(Math.PI, 1 / 30); k++);
    expect(c.update(Math.PI, 1 / 60)).toBe(false);
    team.position.x = 24;
    expect(c.update(Math.PI, 1 / 60)).toBe(true);
    c.dispose();
  });

  it('keep standing when the map is built again; only a new team rises', () => {
    const c = new Colonnade(false);
    c.setSites([rotundaSite(pod(0))], true);
    c.update(0, 1 / 60);
    c.setSites([rotundaSite(pod(0)), teamSite('new', pod(20), 6)], false);
    c.update(0, 1 / 60);
    expect(c.dome).toBe(1);
    // the new team's are still in the ground
    expect(drawn(c)).toBe(ringColumns(4.5, 1.77).length);
    c.dispose();
    expect(c.group.children).toHaveLength(0);
  });
});
