// What an agent looks like in a badge: its picture (PNG, JPG, WebP, GIF) when it has one, else its emoji.
// (No imports from core.ts: core's avatar() uses this.)
import { apiUrl, projectAt } from './client/connection.ts';
import type { Agent } from '../shared/types.ts';

export type FaceOf = Partial<Pick<Agent, 'id' | 'emoji' | 'picture'>>;

/** The picture's URL (it changes when the picture does, so a new one shows at once), or null for the emoji.
 *  project: for an agent of a project that isn't open (an Overview pane). */
export function agentPictureUrl(a: FaceOf | null | undefined, project?: string | null): string | null {
  if (!a?.id || !a.picture) return null;
  return apiUrl(`${projectAt(project)}/agents/${encodeURIComponent(a.id)}/picture`, { v: a.picture.at });
}

/** The class an agent's picture has wherever it is drawn: it fills its badge, which crops it. */
export const PICTURE_CLASS = 'agent-picture block size-full object-cover';

/** The face as plain DOM: an <img> (the emoji again if it won't load), or the emoji's text. */
export function agentFace(a: FaceOf, fallback = '🤖', project?: string | null): Node {
  const emoji = a.emoji || fallback;
  const src = agentPictureUrl(a, project);
  if (!src) return document.createTextNode(emoji);
  const img = document.createElement('img');
  img.src = src;
  // (the emoji stays the text: what a screen reader says, and what shows if pictures are off)
  img.alt = emoji;
  img.draggable = false;
  img.className = PICTURE_CLASS;
  img.addEventListener('error', () => img.replaceWith(document.createTextNode(emoji)), { once: true });
  return img;
}

/** The little rounded square an agent's picture sits in, in a list or menu row. */
export const GLYPH_PICTURE_CLASS = 'inline-block size-3.5 flex-none overflow-hidden rounded-[4px]';

/** An agent's small mark in a list or menu row (plain DOM): its emoji in `emojiClass`, or its picture in a little
 *  rounded square of the same width. */
export function agentGlyph(
  a: FaceOf,
  emojiClass = 'w-3.5 flex-none text-center',
  project?: string | null,
): HTMLElement {
  const span = document.createElement('span');
  span.className = agentPictureUrl(a, project) ? GLYPH_PICTURE_CLASS : emojiClass;
  const face = agentFace(a, '🤖', project);
  // a picture that won't load gives way to the emoji, which sits as an emoji does
  face.addEventListener('error', () => (span.className = emojiClass), { once: true });
  span.append(face);
  return span;
}
