// Settings > Appearance: UI scale, accent colour, animations, chat font, Station quality. Changes apply right away and are saved a moment later.
// The Station's background picture and its opacities belong to the open project (not the settings).
import { Button } from '../ui/button.tsx';
import { Dot, Pill } from '../ui/marks.tsx';
import { useEffect, useRef, useState } from 'react';
import type { CSSProperties } from 'react';
import { Radio } from '@base-ui/react/radio';
import { RadioGroup } from '@base-ui/react/radio-group';
import { Slider } from '@base-ui/react/slider';
import { Toggle } from '@base-ui/react/toggle';
import { ToggleGroup } from '@base-ui/react/toggle-group';
import { attempt, confirmBox, state } from '../core.ts';
import { rpc } from '../client/rpc.ts';
import { rememberSidebarPanel } from '../navlimits.tsx';
import {
  ACCENTS,
  CHAT_FONTS,
  DEFAULT_LOOK,
  STATION_QUALITY,
  accentFor,
  accentTone,
  applyLook,
  stationLevel,
} from '../look.ts';
import { onThemeChange } from '../theme.ts';
import { Row, Section, Segmented } from '../ui/controls.tsx';
import { Icon, reactPage, useAppState } from '../ui/react.tsx';
import { Temple } from '../ui/temple.tsx';
import { backgroundIsVideo, backgroundUrl, pickBackground, removeBackground } from '../projectlogo.ts';
import { showSceneVersions } from '../scene/host.ts';
import { SCENE_TEMPLATES } from '../../shared/scene.ts';
import type { SceneTemplate } from '../../shared/scene.ts';
import { BACKGROUND_OPACITY, backgroundOpacity, mapDotsOpacity } from '../../shared/look.ts';
import type { LookSetting, Project } from '../../shared/types.ts';

const SCALES = [80, 90, 100, 110, 125, 150];
const SAVE_AFTER = 350;
// something to pick from a few that are drawn: the picked one is framed and tinted, as the tiles in New project are
const PICK =
  'cursor-pointer rounded-box border border-line bg-panel text-ink transition-[border-color,background-color,box-shadow] duration-150 hover:border-line-2 hover:bg-panel-2';
// light or dark, as a temple in that material (on: picked)
const THEME = `${PICK} look-theme flex min-w-0 flex-col items-stretch gap-2.5 p-2 pb-2.5 text-[14px] leading-none font-medium [&.on]:border-accent [&.on]:bg-accent/8 [&.on]:shadow-[0_0_0_3px_color-mix(in_srgb,var(--color-accent)_14%,transparent)]`;
// an accent colour to pick: a pot painted with it (--sw) on a shelf, and its name
const SWATCH = `${PICK} look-accent group flex min-w-0 flex-col items-center pt-4 text-[13.5px] leading-none font-medium [&.on]:border-(--sw) [&.on]:bg-[color-mix(in_srgb,var(--sw)_7%,var(--color-panel))] [&.on]:shadow-[0_0_0_3px_color-mix(in_srgb,var(--sw)_16%,transparent)]`;
// a chat font to pick: its name in that font, and whose look it matches
const FONT = `${PICK} look-font flex flex-col items-start gap-1 px-4 py-3.5 text-left [&.on]:border-accent [&.on]:bg-accent/8 [&.on]:shadow-[0_0_0_3px_color-mix(in_srgb,var(--color-accent)_14%,transparent)]`;
// a slider: a groove cut in the stone, filled in the accent up to the bead that runs in it
const TRACK =
  'relative h-1.5 flex-1 rounded-[2px] border border-line-2 bg-panel-2 shadow-[inset_1px_1px_2px_light-dark(rgb(18_42_66/0.12),rgb(0_0_0/0.5))]';
const TRACK_FILL = 'rounded-[1px] bg-accent';
const THUMB =
  'size-4.5 rounded-full border-2 border-panel bg-accent shadow-[0_0_0_1px_var(--color-accent),1px_2px_3px_rgb(0_0_0/0.25)] has-focus-visible:outline has-focus-visible:outline-offset-3 has-focus-visible:outline-accent';

// ---------- light and dark ----------
/** The two materials, whichever one the page is in now (the values of pantheon.css and base.css), for the temples you
 *  pick from: those show both at once. */
const MARBLE = {
  '--stone': '#ffffff',
  '--stone-shade': '#dfe7ee',
  '--stone-edge': '#8497a8',
  '--tympanum': '#1f5fae',
  '--doorway': '#14304f',
  '--lamp': '#f3d48a',
  '--color-glyph': '#1f5fae',
  '--color-taenia': '#b8432a',
  '--color-gilt': '#a97a1c',
  background: "#f4f7f9 url('/pantheon/marble.png') 30% 20% / 640px",
} as CSSProperties;
const GLOSS = {
  '--stone': '#0d0b08',
  '--stone-shade': '#17130c',
  '--stone-edge': '#83693a',
  '--tympanum': '#1c0d07',
  '--doorway': '#000000',
  '--lamp': '#d6b36a',
  '--color-glyph': '#b08d4a',
  '--color-taenia': '#b4552f',
  '--color-gilt': '#d6b36a',
  background: '#000000',
} as CSSProperties;
const THEMES = [
  { value: 'system', label: 'System' },
  { value: 'light', label: 'Light' },
  { value: 'dark', label: 'Dark' },
] as const;

/** A temple in one of the materials; the one you picked has a lamp lit in its doorway. */
const Front = ({ material, lit, className = '' }: { material: CSSProperties; lit: boolean; className?: string }) => (
  <span className={`absolute inset-0 flex items-end justify-center ${className}`.trim()} style={material}>
    <span
      className="mb-2 w-[min(10.5rem,92%)]"
      style={lit ? ({ '--doorway': 'var(--lamp)' } as CSSProperties) : undefined}
    >
      <Temple />
    </span>
  </span>
);

// ---------- the accents' pots ----------
/** One side of a pot, from its middle line out (x) and down (y, its foot at 70), and where its painted bands go. */
interface Pot {
  /** the right half's outline; the left is its mirror */
  half: string;
  /** handles, mirrored too unless `one` */
  handle: string;
  one?: boolean;
  /** its mouth, when one side isn't like the other (a jug's lip) */
  lip?: string;
  /** the Greek key around it: top of the band */
  band: number;
  /** thin lines around it */
  lines: readonly number[];
}
// Six shapes Athenian potters made, one for each accent: olive has the oil flask, amethyst the wine jug
const POTS: Record<string, Pot> = {
  // amphora: a neck, two handles, wide at the shoulder
  aegean: {
    half: 'M-.5 5H9.5V9C9.5 11 6 11 6 13.5L5.6 23C6.5 26.5 18.5 27 18.5 38C18.5 49 8.5 56 6 64.5L10.5 66.5V70H-.5Z',
    handle: 'M6 13C13 10 17 14 15.5 20C14.6 24 13.6 26 13.2 29',
    band: 36,
    lines: [32.5, 46.5, 58],
  },
  // lekythos: the oil flask, a tall drum under a narrow neck
  olive: {
    half: 'M-.5 4H6.5C6.5 9 4 10.5 3.2 14V24C4 28 12.5 28 12.5 34L11.5 54C11 60 5 61.5 4 64.5L8.5 66.5V70H-.5Z',
    handle: 'M3.5 13.5C10 11 12.5 16 11.5 21C11 24 10.3 26 10 30',
    one: true,
    band: 37,
    lines: [33.5, 47.5, 56],
  },
  // kantharos: a deep cup with two high loops
  gold: {
    half: 'M-.5 21H17.5L15.5 37C15 46 5 47.5 3.6 51.5V60C4.4 63.5 12 64 12.5 67V70H-.5Z',
    handle: 'M16.5 24C19 10 27.5 9 26.5 20C25.5 31 20 36 14.5 40',
    band: 27,
    lines: [24, 37.5],
  },
  // krater: the wide bowl wine was mixed in
  terracotta: {
    half: 'M-.5 15H23V19C18 21 17.6 27 17.3 36C17 49 8 51 6 56.5V61C8 63.5 14 64 14.5 67V70H-.5Z',
    handle: 'M15.5 47C22 48 26.5 43 24.5 36.5',
    band: 31,
    lines: [21.5, 27.5, 41.5],
  },
  // oinochoe: the wine jug, with a pinched lip and one tall handle
  amethyst: {
    half: 'M-.5 11H6.5C6.5 15 4.6 16.5 4.6 20C5.5 26 17.5 28 17.5 41C17.5 52 8 57 6.5 64.5L10 66.5V70H-.5Z',
    handle: 'M4.5 12C9 2.5 20 5 20 18C20 25 17.5 29 14 32.5',
    one: true,
    lip: 'M25.5 15C25.5 11.5 23.5 9 22.5 5.5C27 7.5 30 6 33 6.5C37 7 39 9 39 12L36.6 17H27.4Z',
    band: 38,
    lines: [34.5, 48.5, 58],
  },
  // kylix: the shallow drinking cup on a tall foot
  slate: {
    half: 'M-.5 28H23.5C23.5 30 22.5 32 22 33C19 42 7 43.5 3.4 47V60C4.4 64 14 64.5 14.5 67V70H-.5Z',
    handle: 'M21.5 34C26 36 31 32 30.5 26.5',
    band: 32,
    lines: [],
  },
};

/** A pot painted in an accent (--sw), its Greek key left in the other colour (--on). */
function PotArt({ id }: { id: string }) {
  const pot = POTS[id];
  if (!pot) return <span className="my-4 size-8 rounded-full bg-(--sw)" aria-hidden="true" />;
  const body = `look-pot-${id}`;
  const mirror = 'matrix(-1 0 0 1 64 0)';
  const right = 'translate(32 0)';
  return (
    <svg
      aria-hidden="true"
      focusable="false"
      className="block h-[70px] w-16 overflow-visible [transition:transform_0.25s_var(--ease-soft)] group-hover:-translate-y-0.5"
      viewBox="0 0 64 70"
    >
      <defs>
        <clipPath id={body}>
          <path d={pot.half} transform={right} />
          <path d={pot.half} transform={`${mirror} ${right}`} />
        </clipPath>
        <pattern id={`${body}-key`} width="8" height="7" y={pot.band} patternUnits="userSpaceOnUse">
          <path d="M0 6.5H8M.5 7V.5H6.5V4.5H2.5V2.5H5" fill="none" stroke="var(--on)" />
        </pattern>
        {/* light from the upper left, on something round */}
        <linearGradient id={`${body}-round`}>
          <stop offset="0" stopColor="#fff" stopOpacity="0" />
          <stop offset=".26" stopColor="#fff" stopOpacity=".26" />
          <stop offset=".5" stopColor="#fff" stopOpacity="0" />
          <stop offset=".6" stopColor="#000" stopOpacity="0" />
          <stop offset="1" stopColor="#000" stopOpacity=".3" />
        </linearGradient>
      </defs>
      <g fill="none" stroke="var(--sw)" strokeWidth="2.6" strokeLinecap="round">
        <path d={pot.handle} transform={right} />
        {pot.one ? null : <path d={pot.handle} transform={`${mirror} ${right}`} />}
      </g>
      {pot.lip ? <path d={pot.lip} fill="var(--sw)" /> : null}
      <g fill="var(--sw)">
        <path d={pot.half} transform={right} />
        <path d={pot.half} transform={`${mirror} ${right}`} />
      </g>
      <g clipPath={`url(#${body})`}>
        <rect y={pot.band} width="64" height="7" fill={`url(#${body}-key)`} opacity=".92" />
        {pot.lines.map((y) => (
          <rect key={y} y={y} width="64" height="1" fill="var(--on)" opacity=".7" />
        ))}
        <rect x="8" width="48" height="70" fill={`url(#${body}-round)`} />
      </g>
    </svg>
  );
}

type OpacityKey = 'backgroundOpacity' | 'mapDotsOpacity';

// A 0-100% slider for one of the open project's opacities: the Station follows while you drag, and it is
// saved when you let go. Default puts the project back on the look's own value.
function OpacitySlider({
  project,
  field,
  label,
  value,
  hint,
}: {
  project: Project;
  field: OpacityKey;
  label: string;
  value: number;
  hint: string;
}) {
  const [dragging, setDragging] = useState<number | null>(null);
  const shown = dragging ?? value;
  // (the Station reads the open project each frame)
  const live = (n: number | undefined) => {
    const p = state.data?.project;
    if (p?.id !== project.id) return;
    if (n === undefined) delete p[field];
    else p[field] = n;
  };
  const save = async (n: number | null) => {
    live(n ?? undefined);
    await attempt(() => rpc.projects.change({ id: project.id, [field]: n }));
    setDragging(null);
  };
  return (
    <Row title={label} description={hint}>
      <div className="flex w-72 max-w-full items-center gap-3 max-sm:w-full">
        <Slider.Root
          className="flex-1"
          min={0}
          max={100}
          step={5}
          value={shown}
          format={{ style: 'unit', unit: 'percent', maximumFractionDigits: 0 }}
          onValueChange={(v) => {
            const n = Array.isArray(v) ? v[0] : v;
            setDragging(n);
            live(n);
          }}
          onValueCommitted={(v) => void save(Array.isArray(v) ? v[0] : v)}
        >
          <Slider.Control className="flex h-5.5 cursor-pointer touch-none items-center">
            <Slider.Track className={TRACK}>
              <Slider.Indicator className={TRACK_FILL} />
              <Slider.Thumb className={THUMB} aria-label={label} />
            </Slider.Track>
          </Slider.Control>
        </Slider.Root>
        <b className="look-opacity min-w-10 text-right text-[13px] leading-[normal] font-medium text-ink tabular-nums">{`${shown}%`}</b>
        {project[field] !== undefined ? (
          <Button type="button" variant="ghost" size="tiny" onClick={() => void save(null)}>
            Default
          </Button>
        ) : null}
      </div>
    </Row>
  );
}

// The scene look: what it is, and the project's scene versions. (A scene draws the whole picture, so the
// background picture and the map's dots don't apply.)
function StationScene() {
  const proj = useAppState()?.project;
  if (!proj?.id) return null;
  const id = proj.id;
  // a template replaces the scene; the one before stays in its versions
  const start = async (template: SceneTemplate, label: string) => {
    // asked now, not read from the page's state: an agent may have made the scene since the page loaded
    // (and when the server can't say, asking is the safe side)
    const has = await rpc.scene.versions({ project: id }).then(
      (o) => o.present && o.versions.length > 0,
      () => true,
    );
    if (
      has &&
      !(await confirmBox(
        `Replace this project's scene with the ${label.toLowerCase()} scene? The scene you have now stays in its versions.`,
        { ok: 'Replace' },
      ))
    )
      return;
    await attempt(
      () => rpc.scene.start({ project: id, template }),
      `The Station now shows the ${label.toLowerCase()} scene`,
    );
  };
  return (
    <>
      <Row
        title="Scene"
        description={`A page your agents make for ${proj.name}, in the project's .dashboard/scene folder: ask an agent or the Brain for one ("make the Station an underwater garden"). Every change is kept, and a change that doesn't load is never shown in place of one that does.`}
      >
        <Button
          type="button"
          variant="ghost"
          size="small"
          className="look-scene-versions"
          onClick={() => showSceneVersions(id)}
        >
          Versions
        </Button>
      </Row>
      <Row stack title="Start from" description={SCENE_TEMPLATES.map((t) => `${t.label}: ${t.about}`).join(' ')}>
        <div className="flex flex-wrap items-center gap-2">
          {SCENE_TEMPLATES.map((t) => (
            <Button
              key={t.id}
              type="button"
              variant="ghost"
              size="small"
              className="look-scene-template"
              onClick={() => void start(t.id, t.label)}
            >
              {t.label}
            </Button>
          ))}
        </div>
      </Row>
    </>
  );
}

// The open project's picture behind the map: a small preview, buttons to change or remove it, and how strong
// it and the map's dots are.
function StationBackground({ look }: { look: 'classic' | 'world' }) {
  const proj = useAppState()?.project;
  if (!proj?.id) return null;
  const url = backgroundUrl(proj);
  const video = backgroundIsVideo(proj);
  const ref = { id: proj.id, name: proj.name };
  return (
    <>
      <Row
        title="Background"
        description={`A picture or a video behind the map, for ${proj.name} only. A video plays muted, on a loop. Dimmed in the classic look; in the voxel world it takes the sky's place. You can also ask the Brain to set one.`}
      >
        <div className="flex flex-wrap items-center justify-end gap-2.5">
          {url && video ? (
            <video
              className="look-background h-14 w-24 flex-none rounded-ctl border border-line object-cover"
              src={url}
              muted
              loop
              autoPlay
              playsInline
            />
          ) : url ? (
            <img
              className="look-background h-14 w-24 flex-none rounded-ctl border border-line object-cover"
              src={url}
              alt=""
            />
          ) : null}
          <Button type="button" variant="ghost" size="small" onClick={() => void pickBackground(ref)}>
            <Icon name="image" size={13} />
            {video ? 'Change video' : url ? 'Change picture' : 'Add a picture or video'}
          </Button>
          {url ? (
            <Button type="button" variant="ghost" size="small" onClick={() => void removeBackground(ref)}>
              Remove
            </Button>
          ) : null}
        </div>
      </Row>
      {url ? (
        <OpacitySlider
          project={proj}
          field="backgroundOpacity"
          label={video ? 'Video opacity' : 'Picture opacity'}
          value={backgroundOpacity(proj, look)}
          hint={`How strongly the ${video ? 'video' : 'picture'} shows. 0% hides it. Unless you pick one, it is ${BACKGROUND_OPACITY.classic}% in the classic look and ${BACKGROUND_OPACITY.world}% in the voxel world.`}
        />
      ) : null}
      <OpacitySlider
        project={proj}
        field="mapDotsOpacity"
        label="Floor pattern opacity"
        value={mapDotsOpacity(proj)}
        hint="The circles and squares on the classic map's floor. 0% hides them."
      />
    </>
  );
}

export function LookTab() {
  const [look, setLook] = useState<LookSetting>(() => ({ ...DEFAULT_LOOK, ...(state.data?.settings?.look || {}) }));
  // the scale while dragging: shown and applied live, saved when let go
  const [dragging, setDragging] = useState<number | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  // the change waiting to be saved: leaving the tab saves it now rather than dropping it
  const unsaved = useRef<LookSetting | null>(null);
  // the swatches are drawn in the colours for the page's light or dark: draw them again when it switches
  const [, redraw] = useState(0);
  useEffect(() => onThemeChange(() => redraw((n) => n + 1)), []);
  const save = () => {
    clearTimeout(timer.current ?? undefined);
    timer.current = null;
    const next = unsaved.current;
    unsaved.current = null;
    if (!next) return;
    void attempt(() => rpc.settings.save({ look: next })).then((r) => {
      if (r && state.data?.settings) state.data.settings.look = { ...next };
    });
  };
  useEffect(() => save, []);

  const set = (patch: Partial<LookSetting>) => {
    const next = { ...look, ...patch };
    setLook(next);
    setDragging(null);
    applyLook(next);
    unsaved.current = next;
    clearTimeout(timer.current ?? undefined);
    timer.current = setTimeout(save, SAVE_AFTER);
  };
  const scale = dragging ?? look.scale;

  return (
    <div className="flex flex-col gap-10">
      <Section
        title="Colour scheme"
        description="Light or dark pages. System follows your computer, and changes when it does."
      >
        <Row stack title="Theme" titleId="look-theme">
          {/* pressing the picked one again keeps it picked */}
          <ToggleGroup
            className="grid grid-cols-3 gap-3 max-sm:gap-2"
            aria-label="Theme"
            value={[look.theme]}
            onValueChange={(v) => v[0] && set({ theme: v[0] as LookSetting['theme'] })}
          >
            {THEMES.map((t) => (
              <Toggle key={t.value} value={t.value} className={(s) => (s.pressed ? `${THEME} on` : THEME)}>
                <span
                  aria-hidden="true"
                  className="relative block h-32 overflow-hidden rounded-ctl border border-line max-sm:h-22"
                >
                  {t.value !== 'dark' ? (
                    <Front
                      material={MARBLE}
                      lit={look.theme === t.value}
                      className={t.value === 'system' ? '[clip-path:inset(0_50%_0_0)]' : ''}
                    />
                  ) : null}
                  {/* System is half of each, as the day goes round */}
                  {t.value !== 'light' ? (
                    <Front
                      material={GLOSS}
                      lit={look.theme === t.value}
                      className={t.value === 'system' ? '[clip-path:inset(0_0_0_50%)]' : ''}
                    />
                  ) : null}
                </span>
                <span>{t.label}</span>
              </Toggle>
            ))}
          </ToggleGroup>
        </Row>
      </Section>

      <Section
        title="UI scale"
        description="Makes everything bigger or smaller: text, buttons, panels and the Station. Your browser zoom (Ctrl + / Ctrl −) still works on top of this."
      >
        <div className="px-5 py-5">
          <div className="flex items-center gap-3.5">
            <span className="font-brand text-[14px] leading-none font-semibold text-dim" aria-hidden="true">
              A
            </span>
            <Slider.Root
              className="flex-1"
              min={70}
              max={160}
              step={5}
              value={scale}
              format={{ style: 'unit', unit: 'percent', maximumFractionDigits: 0 }}
              onValueChange={(v) => {
                const n = Array.isArray(v) ? v[0] : v;
                setDragging(n);
                applyLook({ ...look, scale: n });
              }}
              onValueCommitted={(v) => set({ scale: Array.isArray(v) ? v[0] : v })}
            >
              <Slider.Control className="flex h-5.5 cursor-pointer touch-none items-center">
                <Slider.Track className={TRACK}>
                  <Slider.Indicator className={TRACK_FILL} />
                  <Slider.Thumb className={THUMB} aria-label="UI scale" />
                </Slider.Track>
              </Slider.Control>
            </Slider.Root>
            <span className="font-brand text-[24px] leading-none font-semibold text-dim" aria-hidden="true">
              A
            </span>
            <b className="look-pct min-w-13 text-right text-[15px] leading-[normal] font-semibold text-ink tabular-nums">{`${scale}%`}</b>
          </div>
          <div className="look-presets mt-4 flex flex-wrap items-center gap-2">
            {SCALES.map((v) => (
              <Button
                key={v}
                size="tiny"
                variant={look.scale === v ? 'primary' : 'ghost'}
                aria-pressed={look.scale === v}
                onClick={() => set({ scale: v })}
              >
                {v === 100 ? '100% (default)' : `${v}%`}
              </Button>
            ))}
          </div>
        </div>
      </Section>

      <Section
        title="Accent colour"
        titleId="look-accent"
        description="The highlight colour for buttons, active tabs, the status dots and focus rings."
      >
        <div className="px-5 py-5">
          <RadioGroup
            className="grid grid-cols-[repeat(auto-fit,minmax(5.75rem,1fr))] gap-3 max-sm:gap-2"
            aria-labelledby="look-accent"
            value={accentFor(look.accent).id}
            onValueChange={(v) => set({ accent: v as LookSetting['accent'] })}
          >
            {ACCENTS.map((a) => (
              <Radio.Root
                key={a.id}
                value={a.id}
                nativeButton
                render={<button type="button" />}
                className={(s) => (s.checked ? `${SWATCH} on` : SWATCH)}
                style={{ '--sw': accentTone(a).c, '--on': accentTone(a).on } as CSSProperties}
                title={a.label}
              >
                <PotArt id={a.id} />
                {/* what it stands on: a shelf; under the picked one a run of Greek key, as under an open tab */}
                <span aria-hidden="true" className="h-[7px] w-full border-t border-line-2 group-[.on]:hidden" />
                <span aria-hidden="true" className="meander w-full bg-(--sw) not-group-[.on]:hidden" />
                <span className="px-2 pt-2.5 pb-3.5">{a.label}</span>
              </Radio.Root>
            ))}
          </RadioGroup>
        </div>
      </Section>

      <Section
        title="Animations"
        description="Panels sliding in and pulses. Reduced keeps the Station moving but turns off most interface motion."
      >
        <Row title="Motion" titleId="look-motion">
          <Segmented
            label="Motion"
            options={[
              { value: 'full', label: 'Full' },
              { value: 'reduced', label: 'Reduced' },
            ]}
            value={look.motion}
            onChange={(v) => set({ motion: v })}
          />
        </Row>
      </Section>

      <Section
        title="Chat font"
        titleId="look-chat-font"
        description="What the messages in chats are written in: yours, your agents’ and the Brain’s. Names, buttons and code keep their own fonts."
      >
        <div className="px-5 py-5">
          <RadioGroup
            className="grid grid-cols-[repeat(auto-fill,minmax(11rem,1fr))] gap-3"
            aria-labelledby="look-chat-font"
            value={look.chatFont}
            onValueChange={(v) => set({ chatFont: String(v) })}
          >
            {CHAT_FONTS.map((f) => (
              <Radio.Root
                key={f.id}
                value={f.id}
                nativeButton
                render={<button type="button" />}
                className={(s) => (s.checked ? `${FONT} on` : FONT)}
              >
                <span className="text-[15px] leading-[1.4]" style={{ fontFamily: f.stack }}>
                  {f.label}
                </span>
                <span className="text-[12.5px] leading-[1.4] text-dim">{f.like}</span>
              </Radio.Root>
            ))}
          </RadioGroup>
        </div>
      </Section>

      <Section
        title="Station look"
        description="Voxel world lights the Station like the world your agents will build: a sky, a sun with soft shadows, glow around bright things and a miniature blur at the edges. Scene shows a page your agents make, drawn any way they like. Classic is the flat map."
      >
        <Row title="Look" titleId="look-station-look">
          <Segmented
            label="Station look"
            options={[
              { value: 'classic', label: 'Classic' },
              { value: 'world', label: 'Voxel world' },
              { value: 'scene', label: 'Scene' },
            ]}
            value={look.stationLook}
            onChange={(v) => set({ stationLook: v })}
          />
        </Row>
        {look.stationLook === 'world' || look.stationLook === 'scene' ? (
          <Row
            title="Quality"
            description={
              look.stationLook === 'scene'
                ? 'How much the scene draws: lower it for older computers. A scene that stays slow steps down by itself.'
                : 'Low has no shadows or glow, for older computers. High adds softer creases and smoother edges.'
            }
          >
            <Segmented
              label="Voxel world quality"
              options={[
                { value: 'low', label: 'Low' },
                { value: 'medium', label: 'Medium' },
                { value: 'high', label: 'High' },
              ]}
              value={look.worldQuality}
              onChange={(v) => set({ worldQuality: v })}
            />
          </Row>
        ) : null}
        {look.stationLook === 'scene' ? <StationScene /> : <StationBackground look={look.stationLook} />}
      </Section>

      <Section
        title="Station quality"
        description="How hard the 3D map works. Lower it if your fans spin up, your battery drains or the map stutters with many agents."
      >
        <Row
          title="Quality"
          titleId="look-station"
          description={<span className="look-station-hint">{stationLevel(look.station).hint}</span>}
        >
          <Segmented
            label="Station quality"
            options={STATION_QUALITY.map((q) => ({ value: q.id, label: q.label }))}
            value={look.station}
            onChange={(v) => set({ station: v })}
          />
        </Row>
      </Section>

      <Section
        title="Sidebar"
        description="What the bottom of the menu shows: what’s set up, or how much of your Claude and Codex plans you’ve used, with Codex’s free limit resets. The Status / Limits switch there does the same."
      >
        <Row title="Shows" titleId="look-sidebar">
          <Segmented
            label="Sidebar shows"
            options={[
              { value: 'status', label: 'Status' },
              { value: 'limits', label: 'Usage limits' },
            ]}
            value={state.data?.project?.sidebar || look.sidebar}
            onChange={(v) => {
              // the menu reads it from here, so it switches now rather than after the save
              if (state.data?.settings) state.data.settings.look = { ...state.data.settings.look, sidebar: v };
              // the open project remembers it too, or its own last choice would win over this
              rememberSidebarPanel(v);
              set({ sidebar: v });
            }}
          />
        </Row>
      </Section>

      <Section title="Preview" description="How the buttons, labels and chat text look with these choices.">
        <div className="flex flex-col gap-4 px-5 py-5">
          <div className="flex flex-wrap items-center gap-2.5">
            <Button size="small">Button</Button>
            <Button variant="ghost" size="small">
              Ghost
            </Button>
            <Pill tone="ok">ready</Pill>
            <span className="inline-flex items-center gap-2 text-[13px] text-dim">
              <Dot tone="on" /> running
            </span>
          </div>
          <p className="look-sample m-0 rounded-box border border-line bg-panel-2 px-4 py-3 font-chat text-[14px] leading-[1.6]">
            Done. I read the three reports and put a one-page summary in <code>notes/summary.md</code>.
          </p>
        </div>
        <div className="flex items-center justify-end px-5 py-3.5">
          <Button variant="ghost" size="small" onClick={() => set({ ...DEFAULT_LOOK })}>
            Reset to default
          </Button>
        </div>
      </Section>
    </div>
  );
}

export const title = () => 'Appearance';
export const { render, unmount } = reactPage(() => <LookTab />);
