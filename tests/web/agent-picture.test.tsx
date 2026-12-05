// An agent's badge shows its picture when it has one (the emoji again if it won't load), else its emoji.
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import type { Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { agentFace, agentGlyph, agentPictureUrl } from '../../web/agentface.ts';
import { avatar } from '../../web/core.ts';
import { AgentGlyph, Avatar } from '../../web/ui/react.tsx';
import { WhoMark } from '../../web/taskboard.tsx';
import { pickAgentPicture } from '../../web/agentpicture.ts';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const withPicture = { id: 'ada-1a2b', emoji: '🦊', color: '#336699', picture: { ext: 'gif', at: 42 } };
const plain = { id: 'bob-3c4d', emoji: '🐙', color: '#336699' };

let root: Root;
beforeEach(() => {
  document.body.innerHTML = '<div id="host"></div>';
  root = createRoot(document.getElementById('host')!);
});
afterEach(() => act(() => root.unmount()));
const show = (node: React.ReactNode) => act(() => root.render(node));
const host = () => document.getElementById('host')!;

describe('agentPictureUrl()', () => {
  it("is the agent's picture route, changing with the picture, or null without one", () => {
    const url = agentPictureUrl(withPicture)!;
    expect(url).toContain('/api/agents/ada-1a2b/picture');
    expect(url).toContain('v=42');
    expect(agentPictureUrl({ ...withPicture, picture: { ext: 'gif', at: 43 } })).not.toBe(url);
    expect(agentPictureUrl(plain)).toBeNull();
    expect(agentPictureUrl({ picture: { ext: 'png', at: 1 } })).toBeNull();
    expect(agentPictureUrl(null)).toBeNull();
  });

  it("asks a project that isn't open through its own address", () => {
    expect(agentPictureUrl(withPicture, 'other project')).toContain('/api/p/other%20project/agents/ada-1a2b/picture');
  });
});

describe('the plain-DOM badge', () => {
  it('shows the picture, filling the badge, or the emoji', () => {
    const img = avatar(withPicture).querySelector('img')!;
    expect(img.getAttribute('src')).toBe(agentPictureUrl(withPicture));
    expect(img.className).toContain('object-cover');
    // (the emoji is its text, for a screen reader or with pictures off)
    expect(img.alt).toBe('🦊');
    const emoji = avatar(plain);
    expect(emoji.querySelector('img')).toBeNull();
    expect(emoji.textContent).toBe('🐙');
  });

  it('goes back to the emoji when the picture will not load', () => {
    const box = document.createElement('div');
    box.append(agentFace(withPicture));
    box.querySelector('img')!.dispatchEvent(new Event('error'));
    expect(box.querySelector('img')).toBeNull();
    expect(box.textContent).toBe('🦊');
  });

  it('keeps a list row the emoji had, and puts a picture in a small rounded square', () => {
    expect(agentGlyph(plain).className).toBe('w-3.5 flex-none text-center');
    const pic = agentGlyph(withPicture);
    expect(pic.className).toContain('rounded-');
    expect(pic.querySelector('img')).not.toBeNull();
  });

  it("puts a list row back as the emoji's when the picture will not load", () => {
    const pic = agentGlyph(withPicture, 'w-4 text-center');
    pic.querySelector('img')!.dispatchEvent(new Event('error'));
    expect(pic.querySelector('img')).toBeNull();
    expect(pic.className).toBe('w-4 text-center');
    expect(pic.textContent).toBe('🦊');
  });
});

describe('the React badge', () => {
  it('shows the picture, and the emoji again if it will not load', () => {
    show(<Avatar agent={withPicture} />);
    const img = host().querySelector('.avatar img')!;
    expect(img.getAttribute('src')).toBe(agentPictureUrl(withPicture));
    act(() => void img.dispatchEvent(new Event('error')));
    expect(host().querySelector('.avatar img')).toBeNull();
    expect(host().querySelector('.avatar')!.textContent).toBe('🦊');
  });

  it("asks the agent's own project for it, in a pane of a project that isn't open", () => {
    show(<Avatar agent={withPicture} project="other" />);
    expect(host().querySelector('.avatar img')!.getAttribute('src')).toBe(agentPictureUrl(withPicture, 'other'));
  });

  it('shows the emoji without a picture, and the robot without either', () => {
    show(
      <>
        <Avatar agent={plain} />
        <Avatar agent={{}} />
      </>,
    );
    expect([...host().querySelectorAll('.avatar')].map((n) => n.textContent)).toEqual(['🐙', '🤖']);
  });

  it('a row glyph and a task mark show the picture too', () => {
    show(
      <>
        <AgentGlyph agent={withPicture} />
        <WhoMark who={`agent:${withPicture.id}`} emoji={withPicture.emoji} face={withPicture} />
        <WhoMark who="brain" />
      </>,
    );
    const [glyph, agentMark, brainMark] = [...host().children];
    expect(glyph.querySelector('img')!.getAttribute('alt')).toBe('🦊');
    expect(agentMark.querySelector('img')).not.toBeNull();
    // the Brain has no picture: its icon
    expect(brainMark.querySelector('img')).toBeNull();
  });

  it("a row glyph whose picture won't load sits as the emoji's", () => {
    show(<AgentGlyph agent={withPicture} className="w-4 text-center" />);
    const glyph = host().firstElementChild!;
    expect(glyph.className).toContain('rounded-');
    act(() => void glyph.querySelector('img')!.dispatchEvent(new Event('error')));
    expect(glyph.querySelector('img')).toBeNull();
    expect(glyph.className).toBe('w-4 text-center');
    expect(glyph.textContent).toBe('🦊');
  });

  it("a worker's mark falls back to the agent's emoji when its picture won't load", () => {
    show(<WhoMark who={`agent:${withPicture.id}`} face={withPicture} />);
    act(() => void host().querySelector('img')!.dispatchEvent(new Event('error')));
    expect(host().querySelector('img')).toBeNull();
    expect(host().textContent).toBe('🦊');
  });

  it("a task mark keeps the agent's colour stripe over its picture", () => {
    show(<WhoMark who={`agent:${withPicture.id}`} face={withPicture} color="#ff0000" />);
    const mark = host().firstElementChild!;
    const stripe = mark.querySelector<HTMLElement>('.who-stripe')!;
    expect(stripe.getAttribute('style')).toContain('background');
    // drawn after the picture, so it sits on top
    expect(mark.lastElementChild).toBe(stripe);
    expect(mark.querySelector('img')).not.toBeNull();
  });

  it("a task of a project that isn't open shows the picture the server sent with it", () => {
    show(
      <WhoMark
        who={`agent:${withPicture.id}`}
        emoji="🦊"
        picture={withPicture.picture}
        project="other"
        color="#336699"
      />,
    );
    expect(host().querySelector('img')!.getAttribute('src')).toBe(agentPictureUrl(withPicture, 'other'));
  });
});

describe('picking a picture', () => {
  // the file box "opens" and the user picks this file
  const choose = (file: File) =>
    vi.spyOn(HTMLInputElement.prototype, 'click').mockImplementation(function (this: HTMLInputElement) {
      Object.defineProperty(this, 'files', { value: [file] });
      this.dispatchEvent(new Event('change'));
    });
  let sent: { url: string; body: { name?: string; data?: string } }[];
  beforeEach(() => {
    sent = [];
    vi.stubGlobal('fetch', async (url: string, init: RequestInit = {}) => {
      const body = init.body ? JSON.parse(String(init.body)) : {};
      sent.push({ url, body });
      return new Response(JSON.stringify({ ...plain, picture: { ext: 'gif', at: 9 } }));
    });
  });
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('sends a GIF as it is, so it keeps moving', async () => {
    choose(new File([new Uint8Array([0x47, 0x49, 0x46, 0x38, 0x39, 0x61])], 'wave.gif', { type: 'image/gif' }));
    const saved = await pickAgentPicture({ id: 'bob-3c4d', name: 'Bob' });
    expect(saved?.picture).toMatchObject({ ext: 'gif' });
    expect(sent).toHaveLength(1);
    expect(sent[0].url).toContain('/api/agents/bob-3c4d/picture');
    expect(sent[0].body.name).toBe('wave.gif');
    expect(sent[0].body.data).toMatch(/^data:image\/gif;base64,R0lGODlh/);
  });

  it('refuses what is not a picture, and a GIF too big, before sending anything', async () => {
    choose(new File(['x'], 'notes.txt', { type: 'text/plain' }));
    expect(await pickAgentPicture({ id: 'bob-3c4d', name: 'Bob' })).toBeNull();
    vi.restoreAllMocks();
    choose(new File([new Uint8Array(5 * 1024 * 1024 + 1)], 'huge.gif', { type: 'image/gif' }));
    expect(await pickAgentPicture({ id: 'bob-3c4d', name: 'Bob' })).toBeNull();
    expect(sent).toHaveLength(0);
  });
});
