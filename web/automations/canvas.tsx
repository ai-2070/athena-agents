// An automation as a picture: cards from left to right, with lines between them. Where each card goes is worked out
// (shared/automations/layout.ts), so cards aren't dragged; the view is: drag the background or scroll to move it,
// pinch, Ctrl and the wheel, or the buttons to zoom. The list of steps beside it is the way through it with a keyboard
// or a screen reader; the cards are buttons too.
import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import type { PointerEvent } from 'react';
import { IconButton } from '../ui/button.tsx';
import { Pill } from '../ui/marks.tsx';
import { Icon } from '../ui/react.tsx';
import { STEP_ICON, stepSubtitle, stepTitle } from '../../shared/automations/describe.ts';
import type { Names } from '../../shared/automations/describe.ts';
import { isTrigger } from '../../shared/automations/graph.ts';
import { layoutGraph } from '../../shared/automations/layout.ts';
import type { LayoutCard, LayoutSlot } from '../../shared/automations/layout.ts';
import type { AutomationGraph } from '../../shared/types.ts';
import { stepLook } from './look.ts';
import type { StepMark } from './look.ts';

const MIN_ZOOM = 0.3;
/** A long one opens at this size, from its start: smaller can't be read. */
const READABLE = 0.85;
const MAX_ZOOM = 1.4;
const PAD = 36;
/** How much of the picture always stays in sight. */
const KEEP = 80;

/** Safari's trackpad pinch: `scale` counts from where it began. */
interface PinchEvent extends UIEvent {
  scale: number;
  clientX: number;
  clientY: number;
}

export interface CanvasProps {
  graph: AutomationGraph;
  names: Names;
  /** A run or a test, drawn over the steps. */
  marks?: Record<string, StepMark> | null;
  /** Steps with something to fix. */
  problems?: ReadonlySet<string>;
  selected?: string | null;
  /** The place where a step is being added. */
  adding?: LayoutSlot | null;
  /** Only to look at: no places for new steps. */
  readOnly?: boolean;
  onSelect?: (id: string) => void;
  onAdd?: (slot: LayoutSlot) => void;
}

export function AutomationCanvas({
  graph,
  names,
  marks = null,
  problems,
  selected,
  adding,
  readOnly = false,
  onSelect,
  onAdd,
}: CanvasProps) {
  // until you zoom: all of it in view when that can still be read ('fit': even when it can't)
  const [chosen, setChosen] = useState<number | 'fit' | 'open'>('open');
  const [size, setSize] = useState<{ width: number; height: number } | null>(null);
  // (the wheel and pinch listeners aren't React's, so they can stop the page itself from scrolling or zooming; they
  // call what the latest draw put here)
  const handlers = useRef<{
    wheel: (e: WheelEvent, el: HTMLElement) => void;
    pinchStart: () => void;
    pinch: (e: PinchEvent, el: HTMLElement) => void;
  } | null>(null);
  const measure = useCallback((el: HTMLDivElement | null) => {
    if (!el) return;
    const observer = new ResizeObserver(([entry]) => {
      if (entry) setSize({ width: entry.contentRect.width, height: entry.contentRect.height });
    });
    observer.observe(el);
    const off = new AbortController();
    const { signal } = off;
    el.addEventListener('wheel', (e) => handlers.current?.wheel(e, el), { passive: false, signal });
    el.addEventListener('gesturestart', (e) => (e.preventDefault(), handlers.current?.pinchStart()), { signal });
    el.addEventListener('gesturechange', (e) => (e.preventDefault(), handlers.current?.pinch(e as PinchEvent, el)), {
      signal,
    });
    el.addEventListener('gestureend', (e) => e.preventDefault(), { signal });
    return () => (observer.disconnect(), off.abort());
  }, []);

  const layout = layoutGraph(graph, { slots: !readOnly });
  const width = layout.width + PAD * 2;
  const height = layout.height + PAD * 2;
  const fit = size ? Math.max(MIN_ZOOM, Math.min(1, size.width / width, size.height / height)) : 1;
  const zoom = chosen === 'fit' ? fit : chosen === 'open' ? Math.max(READABLE, fit) : chosen;
  const [pan, setPan] = useState<{ x: number; y: number } | null>(null);
  const clamp = (x: number, y: number, scale: number) =>
    size
      ? {
          x: Math.min(size.width - KEEP, Math.max(KEEP - width * scale, x)),
          y: Math.min(size.height - KEEP, Math.max(KEEP - height * scale, y)),
        }
      : { x, y };
  // (until it is moved it sits at the left, halfway down)
  const view = pan ? clamp(pan.x, pan.y, zoom) : { x: 0, y: size ? (size.height - height * zoom) / 2 : 0 };

  // Several wheel events can come before the next draw, so they read and write the zoom and place here.
  const live = useRef({ zoom, view });
  const pinchFrom = useRef(1);
  /** Zooms towards a point, so what is under the pointer stays there. */
  const zoomAt = (next: number, px: number, py: number) => {
    const scale = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, next));
    const from = live.current;
    const ratio = scale / from.zoom;
    const to = clamp(px - (px - from.view.x) * ratio, py - (py - from.view.y) * ratio, scale);
    live.current = { zoom: scale, view: to };
    setChosen(scale);
    setPan(to);
  };
  useLayoutEffect(() => {
    live.current = { zoom, view };
    const inside = (e: { clientX: number; clientY: number }, el: HTMLElement): [number, number] => {
      const box = el.getBoundingClientRect();
      return [e.clientX - box.left, e.clientY - box.top];
    };
    handlers.current = {
      wheel: (e, el) => {
        e.preventDefault();
        const unit = e.deltaMode === 1 ? 16 : 1; // (Firefox can count lines)
        if (e.ctrlKey || e.metaKey) {
          const by = Math.max(-50, Math.min(50, e.deltaY * unit));
          return zoomAt(live.current.zoom * Math.exp(-by * 0.01), ...inside(e, el));
        }
        const from = live.current.view;
        const to = clamp(from.x - e.deltaX * unit, from.y - e.deltaY * unit, live.current.zoom);
        live.current = { ...live.current, view: to };
        setPan(to);
      },
      pinchStart: () => void (pinchFrom.current = live.current.zoom),
      pinch: (e, el) => zoomAt(pinchFrom.current * e.scale, ...inside(e, el)),
    };
  });

  // a step picked in the list, or just added, may be out of sight: move just enough to show it
  const shownId = selected || adding?.id;
  const reveal = useRef<() => void>(() => {});
  reveal.current = () => {
    const box = layout.items.find((i) => i.id === shownId);
    if (!box || !size) return;
    const near = (at: number, length: number, start: number, room: number) => {
      const from = start + (PAD + at) * zoom;
      const margin = 24;
      const over = from + length * zoom + margin - room;
      return from < margin ? start + margin - from : over > 0 ? start - over : start;
    };
    const to = { x: near(box.x, box.width, view.x, size.width), y: near(box.y, box.height, view.y, size.height) };
    if (to.x !== view.x || to.y !== view.y) setPan(clamp(to.x, to.y, zoom));
  };
  const measured = !!size;
  useLayoutEffect(() => reveal.current(), [shownId, measured]);

  const drag = useRef<{ pointer: number; x: number; y: number } | null>(null);
  const startDrag = (e: PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 || (e.target as Element).closest('button')) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = { pointer: e.pointerId, x: e.clientX - view.x, y: e.clientY - view.y };
  };
  const moveDrag = (e: PointerEvent<HTMLDivElement>) => {
    const from = drag.current;
    if (from?.pointer === e.pointerId) setPan(clamp(e.clientX - from.x, e.clientY - from.y, zoom));
  };
  const endDrag = (e: PointerEvent<HTMLDivElement>) => {
    if (drag.current?.pointer === e.pointerId) drag.current = null;
  };
  const step = (by: number) =>
    zoomAt(Math.round((zoom + by) * 10) / 10, (size?.width || 0) / 2, (size?.height || 0) / 2);
  // where a line meets a block: one clamp on each side that has lines
  const clamps = layout.items.flatMap((i) =>
    i.type === 'slot'
      ? []
      : [
          ...(layout.edges.some((e) => e.to === i.id) ? [{ id: `${i.id}:in`, x: i.x, y: i.y + i.height / 2 }] : []),
          ...(layout.edges.some((e) => e.from === i.id)
            ? [{ id: `${i.id}:out`, x: i.x + i.width, y: i.y + i.height / 2 }]
            : []),
        ],
  );
  /** Whether the run or test went along this line (null: nothing is drawn over). */
  const taken = (from: string, to: string): boolean | null =>
    marks ? !!marks[from] && !!marks[to] && marks[to].status !== 'skipped' : null;

  return (
    <div className="relative h-full min-h-0 overflow-hidden rounded-box border border-line bg-bg">
      <div
        ref={measure}
        className="paving h-full cursor-grab touch-none overflow-hidden select-none active:cursor-grabbing"
        style={{ backgroundPosition: `${view.x}px ${view.y}px` }}
        onPointerDown={startDrag}
        onPointerMove={moveDrag}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
      >
        <div
          className="relative origin-top-left"
          style={{ width, height, transform: `translate(${view.x}px, ${view.y}px) scale(${zoom})` }}
        >
          <svg className="pointer-events-none absolute inset-0" width={width} height={height} aria-hidden="true">
            <g transform={`translate(${PAD} ${PAD})`} fill="none" stroke="currentColor">
              {layout.edges.map((e) => {
                const on = taken(e.from, e.to);
                return (
                  <path
                    key={e.id}
                    d={e.path}
                    strokeWidth={on ? 2 : 1.5}
                    strokeDasharray={e.toSlot || on === false ? '4 4' : undefined}
                    className={on ? 'text-accent' : on === false ? 'text-line-2' : 'text-icon'}
                  />
                );
              })}
            </g>
          </svg>
          <div className="absolute" style={{ left: PAD, top: PAD }}>
            {layout.edges.map((e) =>
              e.label ? (
                <span
                  key={e.id}
                  className="absolute -translate-1/2 rounded-[2px] border border-line-2 bg-panel px-1.5 py-0.5 text-[11.5px] leading-tight font-medium text-dim"
                  style={{ left: e.label.x, top: e.label.y }}
                >
                  {e.branch === 'yes' ? 'Yes' : 'No'}
                </span>
              ) : null,
            )}
            {layout.items.map((item) =>
              item.type === 'slot' ? (
                <button
                  key={item.id}
                  type="button"
                  data-slot={item.id}
                  aria-label={`Add a step${item.branch ? ` on ${item.branch === 'yes' ? 'Yes' : 'No'}` : ''}`}
                  onClick={() => onAdd?.(item)}
                  className={`absolute flex cursor-pointer items-center justify-center gap-1.5 rounded-[2px] border border-dashed bg-bg text-[12.5px] font-medium transition-colors hover:border-accent hover:text-accent focus-visible:border-accent focus-visible:outline-none ${adding?.id === item.id ? 'border-accent text-accent' : 'border-line-2 text-dim'}`}
                  style={{ left: item.x, top: item.y, width: item.width, height: item.height }}
                >
                  <Icon name="plus" size={13} />
                  Add step
                </button>
              ) : (
                <StepCard
                  key={item.id}
                  item={item}
                  names={names}
                  marked={!!marks}
                  mark={marks?.[item.id]}
                  problem={!!problems?.has(item.id)}
                  selected={selected === item.id}
                  onSelect={onSelect}
                />
              ),
            )}
          </div>
          <svg className="pointer-events-none absolute inset-0" width={width} height={height} aria-hidden="true">
            {clamps.map((c) => (
              <path key={c.id} className="clamp" d={CLAMP} transform={`translate(${PAD + c.x} ${PAD + c.y})`} />
            ))}
          </svg>
        </div>
      </div>
      <div className="absolute right-3 bottom-3 flex items-center gap-0.5 rounded-ctl border border-line-2 bg-panel p-0.5 shadow-card">
        <IconButton type="button" variant="plain" aria-label="Zoom out" title="Zoom out" onClick={() => step(-0.1)}>
          <Icon name="minus" size={14} />
        </IconButton>
        <span className="w-11 text-center text-[12px] text-dim tabular-nums">{`${Math.round(zoom * 100)}%`}</span>
        <IconButton type="button" variant="plain" aria-label="Zoom in" title="Zoom in" onClick={() => step(0.1)}>
          <Icon name="plus" size={14} />
        </IconButton>
        <IconButton
          type="button"
          variant="plain"
          aria-label="Show all of it"
          title="Show all of it"
          onClick={() => (setChosen('fit'), setPan(null))}
        >
          <Icon name="maximize-2" size={14} />
        </IconButton>
      </div>
    </div>
  );
}

/** A metal clamp, cut like a butterfly: half in the block, half in what it is joined to. Masons set them across a
 *  joint. */
const CLAMP = 'M-8 -5L0 -2L8 -5V5L0 2L-8 5Z';

/** The step's icon on a small plate; what starts the automation has it in the accent. */
export function StepIcon({ kind, small = false }: { kind: LayoutCard['step']['kind']; small?: boolean }) {
  const start = kind.startsWith('trigger.');
  return (
    <span
      aria-hidden="true"
      className={`grid flex-none place-items-center border ${small ? 'size-7 rounded-ctl' : 'size-8 rounded-ctl'} ${start ? 'border-accent/25 bg-accent/10 text-accent' : 'border-line bg-panel-2 text-dim'}`}
    >
      <Icon name={STEP_ICON[kind]} size={small ? 14 : 16} />
    </span>
  );
}

function StepCard({
  item,
  names,
  marked,
  mark,
  problem,
  selected,
  onSelect,
}: {
  item: LayoutCard;
  names: Names;
  marked: boolean;
  mark?: StepMark;
  problem: boolean;
  selected: boolean;
  onSelect?: (id: string) => void;
}) {
  const s = item.step;
  const look = stepLook(mark);
  // (a check that reads an earlier result isn't asking anyone)
  const label = mark?.status === 'depends' && s.kind !== 'condition.ask' ? 'Depends' : look.label;
  const edge = selected ? 'border-accent' : problem ? 'border-red/60' : 'border-line-2 hover:border-icon';
  return (
    <button
      type="button"
      data-step={s.id}
      aria-pressed={selected}
      onClick={() => onSelect?.(s.id)}
      className={`ashlar absolute flex cursor-pointer flex-col justify-center gap-2 overflow-hidden rounded-[2px] border bg-panel px-4 text-left transition-colors focus-visible:border-accent focus-visible:outline-none ${edge} ${marked && (!mark || mark.status === 'skipped') ? '*:opacity-50' : ''}`}
      style={{ left: item.x, top: item.y, width: item.width, height: item.height }}
    >
      <span className="flex w-full items-start gap-2.5">
        <StepIcon kind={s.kind} />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[13.5px] leading-snug font-semibold text-ink">{stepTitle(s)}</span>
          <span
            className={`text-[12.5px] leading-snug text-dim ${marked || problem ? 'block truncate' : 'line-clamp-2'}`}
          >
            {stepSubtitle(s, names)}
          </span>
        </span>
      </span>
      {marked ? (
        <span className="flex w-full items-center gap-2">
          <Pill tone={look.tone} className="flex-none py-0!">
            {isTrigger(s) && mark?.status === 'skipped' ? "Wouldn't start" : label}
          </Pill>
          <span className="min-w-0 truncate text-[12px] text-dim">{mark?.note}</span>
        </span>
      ) : problem ? (
        <span className="flex items-center gap-1.5 text-[12px] font-medium text-red">
          <Icon name="triangle-alert" size={12} />
          Needs a look
        </span>
      ) : null}
    </button>
  );
}
