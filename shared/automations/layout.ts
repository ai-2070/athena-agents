// Where each step goes on the canvas. An automation is a tree, so it has one good layout, left to right, worked out
// here and never saved. What follows a step is stacked in rows, with the step level with their middle. Where nothing
// follows yet there is a "+" place for the next step.
import { isCondition, triggerOf } from './graph.ts';
import type { Branch } from './graph.ts';
import type { AutomationGraph, AutomationStep } from '../types.ts';

export const CARD = { width: 272, height: 96 } as const;
export const SLOT = { width: 120, height: 34 } as const;
export const GAP_X = 72;
export const GAP_Y = 24;
const ROW = CARD.height + GAP_Y;

interface Box {
  id: string;
  x: number;
  y: number;
  width: number;
  height: number;
}
export interface LayoutCard extends Box {
  type: 'step';
  step: AutomationStep;
}
/** A place for a new step: after the last one, or on a question's empty branch. */
export interface LayoutSlot extends Box {
  type: 'slot';
  parentId: string;
  branch?: Branch;
}
export interface LayoutEdge {
  id: string;
  from: string;
  /** a step's id, or a slot's */
  to: string;
  branch?: Branch;
  /** an SVG path: out of the right side, across, up or down, and in */
  path: string;
  label: { x: number; y: number } | null;
  toSlot: boolean;
}
export interface Layout {
  items: (LayoutCard | LayoutSlot)[];
  edges: LayoutEdge[];
  width: number;
  height: number;
}

interface Child {
  id: string;
  branch?: Branch;
  slot: boolean;
}
const slotId = (parentId: string, branch?: Branch) => `slot:${parentId}${branch ? `:${branch}` : ''}`;

/** What follows a step, Yes above No, with a slot where nothing does. */
function childrenOf(g: AutomationGraph, s: AutomationStep, slots: boolean): Child[] {
  const out = g.edges.filter((e) => e.from === s.id);
  if (isCondition(s))
    return (['yes', 'no'] as const).flatMap((branch): Child[] => {
      const e = out.find((x) => x.branch === branch);
      if (e) return [{ id: e.to, branch, slot: false }];
      return slots ? [{ id: slotId(s.id, branch), branch, slot: true }] : [];
    });
  if (out.length) return out.map((e) => ({ id: e.to, slot: false }));
  return slots ? [{ id: slotId(s.id), slot: true }] : [];
}

export function layoutGraph(g: AutomationGraph, { slots = true }: { slots?: boolean } = {}): Layout {
  const byId = new Map(g.steps.map((s) => [s.id, s]));
  const items: Layout['items'] = [];
  const edges: LayoutEdge[] = [];
  const placed = new Set<string>();
  let row = 0;

  /** Places a step and what follows it; gives back its vertical middle. */
  const place = (s: AutomationStep, depth: number): number => {
    placed.add(s.id);
    const x = depth * (CARD.width + GAP_X);
    const kids = childrenOf(g, s, slots).filter((k) => k.slot || (byId.has(k.id) && !placed.has(k.id)));
    const middles = kids.map((k) => {
      if (!k.slot) return place(byId.get(k.id)!, depth + 1);
      const middle = row++ * ROW + CARD.height / 2;
      items.push({
        type: 'slot',
        id: k.id,
        parentId: s.id,
        ...(k.branch ? { branch: k.branch } : {}),
        x: x + CARD.width + GAP_X,
        y: middle - SLOT.height / 2,
        ...SLOT,
      });
      return middle;
    });
    const middle = middles.length ? (middles[0] + middles.at(-1)!) / 2 : row++ * ROW + CARD.height / 2;
    kids.forEach((k, i) => edges.push(edgeTo(s.id, k, x, middle, middles[i])));
    items.push({ type: 'step', id: s.id, step: s, x, y: middle - CARD.height / 2, ...CARD });
    return middle;
  };
  const root = triggerOf(g);
  if (root) place(root, 0);
  // steps nothing leads to still show, below the tree
  for (const s of g.steps) if (!placed.has(s.id)) place(s, 0);
  return {
    items,
    edges,
    width: Math.max(CARD.width, ...items.map((i) => i.x + i.width)),
    height: Math.max(CARD.height, ...items.map((i) => i.y + i.height)),
  };
}

function edgeTo(from: string, k: Child, x: number, middle: number, kidMiddle: number): LayoutEdge {
  const x1 = x + CARD.width;
  const elbow = x1 + GAP_X / 2;
  return {
    id: `${from}->${k.id}`,
    from,
    to: k.id,
    ...(k.branch ? { branch: k.branch } : {}),
    path: `M ${x1} ${middle} H ${elbow} V ${kidMiddle} H ${x1 + GAP_X}`,
    label: k.branch ? { x: elbow, y: middle + (kidMiddle - middle) / 2 } : null,
    toSlot: k.slot,
  };
}
