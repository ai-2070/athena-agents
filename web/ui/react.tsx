// What a React page needs from the rest of the app: a place to mount, the live app state, and icons.
import { Fragment, useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import type { CSSProperties, DependencyList, ReactNode } from 'react';
import { createAppRoot } from './root.tsx';
import { h, mount, onEvent, onReconnect, onState, state } from '../core.ts';
import { release } from '../release.ts';
import { agentPictureUrl, GLYPH_PICTURE_CLASS, PICTURE_CLASS } from '../agentface.ts';
import type { FaceOf } from '../agentface.ts';
import type { AppState, ServerEvent } from '../../shared/types.ts';

/** Draws a React page into the router's page element. unmount() when you leave the page. */
export function mountReact(el: HTMLElement, node: ReactNode): { unmount: () => void } {
  const root = createAppRoot(el, { strict: true });
  root.render(node);
  return { unmount: () => root.unmount() };
}

/** What the router hands a page: setTitle() changes the title at the top. */
export interface PageContext {
  setTitle: (title: string) => void;
}

/** A page module's render() and unmount() for a page drawn by React:
 *  export const { render, unmount } = reactPage((params) => <MyPage params={params} />); */
export function reactPage(page: (params: string[], view: PageContext) => ReactNode): {
  render: (el: HTMLElement, params?: string[], view?: PageContext) => void;
  unmount: () => void;
} {
  let mounted: { unmount: () => void } | null = null;
  return {
    render(el, params = [], view = { setTitle: () => {} }) {
      mounted?.unmount();
      mounted = mountReact(el, page(params, view));
    },
    unmount() {
      mounted?.unmount();
      mounted = null;
    },
  };
}

/** Runs fn for live events from the server (only the latest fn, so it can read fresh state). */
export function useServerEvents(fn: (ev: ServerEvent) => void): void {
  const latest = useRef(fn);
  latest.current = fn;
  useEffect(() => onEvent((ev) => latest.current(ev)), []);
}

/** Runs fn when the live events come back after they dropped (the server restarted, the PC slept): what was missed
 *  meanwhile isn't sent again, so what builds on events loads again. */
export function useReconnect(fn: () => void): void {
  const latest = useRef(fn);
  latest.current = fn;
  useEffect(() => onReconnect(() => latest.current()), []);
}

/** A plain-DOM piece (a file preview, markdown, the 3D viewer) inside a React page. make() runs again
 *  only when deps change, so the piece keeps its own state between redraws. */
export function DomNode({
  make,
  deps,
  className,
  as = 'div',
}: {
  make: () => Node | null;
  deps: DependencyList;
  className?: string;
  as?: 'div' | 'span';
}) {
  const node = useMemo(make, deps);
  const ref = useCallback((el: HTMLElement | null) => void (el && el.replaceChildren(...(node ? [node] : []))), [node]);
  // a piece made again, or gone with its page, lets go of what it holds (a 3D model, an observer). Not at once:
  // StrictMode takes effects down and up again, and the same piece is still shown then
  const shown = useRef<Node | null>(null);
  useEffect(() => {
    shown.current = node;
    return () => {
      shown.current = null;
      queueMicrotask(() => {
        if (shown.current !== node) release(node);
      });
    };
  }, [node]);
  return as === 'span' ? <span ref={ref} className={className} /> : <div ref={ref} className={className} />;
}

/** A page module that still draws plain DOM (render/unmount/onEvent, as in app.ts). */
export interface PlainView {
  render(el: HTMLElement, params?: string[]): unknown;
  unmount?(): unknown;
  onEvent?(ev: ServerEvent): unknown;
}

/** Runs a plain-DOM page inside a React page (a Settings tab), with live events, until React moves on.
 *  Each mount gets a fresh element, so a slow render from a page you left lands out of sight. */
export function ViewHost({
  view,
  params = [],
  hostRef,
}: {
  view: PlainView;
  params?: string[];
  hostRef?: (el: HTMLDivElement | null) => void;
}) {
  const box = useRef<HTMLDivElement | null>(null);
  const key = params.join('/');
  useEffect(() => {
    const el = document.createElement('div');
    box.current!.append(el);
    let live = true;
    Promise.resolve(view.render(el, key ? key.split('/') : [])).catch((e: unknown) => {
      if (live)
        mount(
          el,
          h(
            'div.panel',
            h('p', { class: 'text-red' }, `Something went wrong: ${e instanceof Error ? e.message : String(e)}`),
          ),
        );
    });
    return () => {
      live = false;
      view.unmount?.();
      el.remove();
    };
  }, [view, key]);
  useServerEvents((ev) => view.onEvent?.(ev));
  return <div ref={(el) => ((box.current = el), hostRef?.(el))} />;
}

const subscribe = (fn: () => void) => onState(fn);
const read = () => state.data;

/** The app's state (GET /api/state), redrawn whenever it refreshes. Null until the first load. */
export const useAppState = (): AppState | null => useSyncExternalStore(subscribe, read);

/** What belongs to the open project (an agent's, a routine's, a team's editor): drawn afresh when
 *  another project is opened, so a form loaded from the old one can't be saved into the new one. */
export function ProjectScoped({ children }: { children: ReactNode }) {
  const project = useAppState()?.project?.id || '';
  return <Fragment key={project}>{children}</Fragment>;
}

/** What goes in an agent's badge: its picture, filling the badge (which crops it), or its emoji. The emoji comes
 *  back if the picture won't load. project: for an agent of a project that isn't open (an Overview pane). */
export function AgentFace({
  agent,
  fallback = '🤖',
  project,
}: {
  agent: FaceOf;
  fallback?: ReactNode;
  project?: string | null;
}) {
  const [src, broke] = usePicture(agent, project);
  if (!src) return <>{agent.emoji || fallback}</>;
  return <PictureImg src={src} alt={agent.emoji || '🤖'} onError={broke} />;
}

// The picture's URL, or null with none or once it has failed to load (a new picture is tried again).
function usePicture(agent: FaceOf, project?: string | null): [string | null, () => void] {
  const src = agentPictureUrl(agent, project);
  const [broken, setBroken] = useState<string | null>(null);
  return [src && broken !== src ? src : null, () => setBroken(src)];
}

// (the emoji stays the text: what a screen reader says, and what shows if pictures are off)
const PictureImg = ({ src, alt, onError }: { src: string; alt: string; onError: () => void }) => (
  <img src={src} alt={alt} draggable={false} className={PICTURE_CLASS} onError={onError} />
);

/** An agent's small mark in a list or menu row: its emoji in `className`, or its picture in a little rounded square
 *  of the same width (the plain-DOM agentGlyph()). */
export function AgentGlyph({
  agent,
  className = 'w-3.5 flex-none text-center',
  project,
}: {
  agent: FaceOf;
  className?: string;
  project?: string | null;
}) {
  // (a picture that won't load gives way to the emoji, which sits as an emoji does)
  const [src, broke] = usePicture(agent, project);
  return (
    <span className={src ? GLYPH_PICTURE_CLASS : className}>
      {src ? <PictureImg src={src} alt={agent.emoji || '🤖'} onError={broke} /> : agent.emoji || '🤖'}
    </span>
  );
}

/** An agent's round badge: its picture or emoji on its colour (the plain-DOM avatar()).
 *  project: for an agent of a project that isn't open (an Overview pane). */
export function Avatar({
  agent,
  lg = false,
  project,
}: {
  agent: FaceOf & { color?: string };
  lg?: boolean;
  project?: string | null;
}) {
  return (
    <div
      className={`avatar${lg ? ' lg' : ''}`}
      style={{ '--agent-color': agent.color || 'var(--color-accent)' } as CSSProperties}
    >
      <AgentFace agent={agent} project={project} />
    </div>
  );
}

/** One line of text that, when it is cut off, slowly scrolls to its end while the pointer is over it (or over
 *  the element `host` finds up the tree, such as the card it is in) and eases back after. */
export function HoverScroll({
  children,
  className = '',
  host,
}: {
  children: ReactNode;
  className?: string;
  host?: string;
}) {
  const outer = useRef<HTMLSpanElement>(null);
  const inner = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const box = outer.current;
    const text = inner.current;
    if (!box || !text) return;
    const area = (host && box.closest(host)) || box;
    const enter = () => {
      const over = text.scrollWidth - box.clientWidth;
      if (over <= 0) return;
      // a steady reading pace, after a short wait
      text.style.transition = `transform ${over / 45 + 0.3}s linear 0.35s`;
      text.style.transform = `translateX(${-over}px)`;
    };
    const leave = () => {
      text.style.transition = 'transform 0.25s ease-out';
      text.style.transform = '';
    };
    area.addEventListener('mouseenter', enter);
    area.addEventListener('mouseleave', leave);
    return () => {
      area.removeEventListener('mouseenter', enter);
      area.removeEventListener('mouseleave', leave);
    };
  }, [host]);
  // (the right edge fades out instead of an ellipsis, which a moving line can't keep)
  return (
    <span
      ref={outer}
      className={`block overflow-hidden whitespace-nowrap [mask-image:linear-gradient(to_right,#000_calc(100%_-_14px),transparent)] ${className}`}
    >
      <span ref={inner} className="inline-flex items-center gap-1 will-change-transform">
        {children}
      </span>
    </span>
  );
}

// Icons live in web/ui/icon.tsx (so a dialog can draw one without coming through here); re-exported so the
// pages keep asking this module for them.
export { Icon, IconWeightProvider, useIconWeight } from './icon.tsx';
export type { IconWeight } from './icon.tsx';
