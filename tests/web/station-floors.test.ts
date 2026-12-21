// The Station remembers where you were on each project's floor (camera and pick) across a switch.
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { floorViews, pickStillThere } from '../../web/views/stationfloors.ts';
import type { FloorCam } from '../../web/views/stationfloors.ts';

const cam = (x: number, zoom = 1): FloorCam => ({
  target: new THREE.Vector3(x, 0, 0),
  az: 0.5,
  el: 0.6,
  zoom,
  view: 80,
  goal: null,
});

describe('floorViews', () => {
  it('keeps each project its own view, unchanged by later moves', () => {
    const floors = floorViews();
    const c = cam(3, 2);
    floors.keep('p1', c, { type: 'agent', id: 'a1' });
    floors.keep('p2', cam(-4), null);
    c.target.set(99, 0, 0);
    expect(floors.recall('p1')).toEqual(
      expect.objectContaining({ zoom: 2, az: 0.5, el: 0.6, view: 80, pick: { type: 'agent', id: 'a1' } }),
    );
    expect(floors.recall('p1')!.target.x).toBe(3);
    expect(floors.recall('p2')!.target.x).toBe(-4);
    expect(floors.recall('p3')).toBeNull();
    expect(floors.recall(null)).toBeNull();
  });

  it('a glide under way counts as arrived', () => {
    const floors = floorViews();
    const c = { ...cam(0), goal: { target: new THREE.Vector3(5, 0, 1), zoom: 2.2 } };
    floors.keep('p1', c, null);
    expect(floors.recall('p1')!.target.toArray()).toEqual([5, 0, 1]);
    expect(floors.recall('p1')!.zoom).toBe(2.2);
  });
});

describe('pickStillThere', () => {
  const on = { agents: (id: string) => id === 'a1', teams: (id: string) => id === 't1' };
  it('brings back an agent or team that is still on the floor, and the Brain', () => {
    expect(pickStillThere({ type: 'agent', id: 'a1' }, on)).toEqual({ type: 'agent', id: 'a1' });
    expect(pickStillThere({ type: 'branch', id: 't1' }, on)).toEqual({ type: 'branch', id: 't1' });
    expect(pickStillThere({ type: 'brain' }, on)).toEqual({ type: 'brain' });
  });
  it('leaves closed what is gone, and integrations and the world', () => {
    expect(pickStillThere({ type: 'agent', id: 'gone' }, on)).toBeNull();
    expect(pickStillThere({ type: 'branch', id: 'gone' }, on)).toBeNull();
    expect(pickStillThere({ type: 'int', id: 'slack' }, on)).toBeNull();
    expect(pickStillThere({ type: 'world' }, on)).toBeNull();
    expect(pickStillThere(null, on)).toBeNull();
  });
});
