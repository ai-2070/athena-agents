// An automation from elsewhere (a backup, a project folder, an old version): checked as one from the page would be,
// and always off, so a folder you open never starts work by itself.
import { automationGraph } from '../../shared/api/automations.ts';
import type { Automation } from '../../shared/types.ts';

const text = (v: unknown, max: number): string => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const num = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) ? v : undefined);
const whole = (v: unknown, d: number, min: number, max: number): number =>
  Math.min(max, Math.max(min, Math.round(num(v) ?? d)));

export const DEFAULT_COOLDOWN = 5;
export const DEFAULT_PER_DAY = 50;
export const cooldown = (v: unknown, d = DEFAULT_COOLDOWN): number => whole(v, d, 0, 30 * 24 * 60);
export const perDay = (v: unknown, d = DEFAULT_PER_DAY): number => whole(v, d, 1, 200);

/** It as the automation `id`, off; null when it isn't one. */
export function cleanAutomation(raw: unknown, id: string): Automation | null {
  if (!raw || typeof raw !== 'object' || !/^[\w.-]+$/.test(id) || id.startsWith('.')) return null;
  const v = raw as Partial<Record<keyof Automation, unknown>>;
  const graph = automationGraph.safeParse(v.graph);
  const name = text(v.name, 120);
  if (!graph.success || !name) return null;
  const createdAt = num(v.createdAt);
  return {
    id,
    name,
    description: text(v.description, 500),
    graph: graph.data,
    enabled: false,
    cooldownMinutes: cooldown(v.cooldownMinutes),
    perDay: perDay(v.perDay),
    createdBy: v.createdBy === 'brain' ? 'brain' : 'you',
    ...(createdAt === undefined ? {} : { createdAt }),
  };
}

/** The ones in a list from elsewhere. */
export const cleanAutomations = (list: unknown): Automation[] =>
  (Array.isArray(list) ? (list as { id?: unknown }[]) : [])
    .map((a) => (typeof a?.id === 'string' ? cleanAutomation(a, a.id) : null))
    .filter((a): a is Automation => a !== null);
