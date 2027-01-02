// Programs: what's installed and running on this PC, ComfyUI, and every Start Menu app.
import { Button, ButtonLink } from '../ui/button.tsx';
import { Dot, Pill } from '../ui/marks.tsx';
import { Plate } from '../ui/surface.tsx';
import { useCallback, useEffect, useState } from 'react';
import { attempt, lightbox, toast, navigate } from '../core.ts';
import { rpc } from '../client/rpc.ts';
import { Field, PanelNote, Row, SearchBox, Section } from '../ui/controls.tsx';
import { reactPage, useServerEvents, DomNode } from '../ui/react.tsx';
import { SelectControl } from '../ui/select.tsx';
import type { ComfyQueueStatus, Program, StartMenuApp } from '../../shared/types.ts';
import { appIconStyle, appIconUrl } from '../appicons.ts';
import { programIcon } from '../programicons.ts';
import { onThemeChange } from '../theme.ts';

type ProgramInfo = Program;
/** GET /api/comfyui */
interface ComfyInfo {
  status: ComfyQueueStatus;
  workflows: { name: string; dir: string }[];
}

const CATS: [string, string][] = [
  ['ai', 'AI tools'],
  ['3d', '3D and animation'],
  ['creative', 'Images and design'],
  ['video', 'Video'],
  ['audio', 'Audio and music'],
  ['cad', 'CAD'],
  ['print', '3D printing'],
  ['nvidia', 'NVIDIA'],
  ['browser', 'Browsers'],
  ['dev', 'Developer tools'],
  ['office', 'Other'],
];

const ABOUT: Partial<Record<string, string>> = {
  claude: 'Agents run on it. Open it in a terminal from Terminals.',
  hermes: 'Agents run on your Hermes profiles; hermes_ask lets any agent consult one.',
  pi: 'Agents can run on pi (Agents > Brain > pi).',
  omp: 'Agents can run on oh-my-pi (Agents > Brain > oh-my-pi).',
  openclaw: 'Agents can run on your OpenClaw agents (Agents > Brain > OpenClaw).',
  opencode: 'Agents can run on opencode (Agents > Brain > opencode).',
  orca: 'Agents with the Orca tools can run Orca commands.',
  comfyui: 'Agents with ComfyUI tools run your saved workflows.',
  lmstudio: 'Start its local server to use local models (Eve > LM Studio).',
  ollama: 'Local models through Eve > Ollama.',
  netdesk: 'Your team social desk.',
  blender: 'Agents run Blender Python headless: build, render, export.',
  premiere: 'Agents open projects; edits go through ffmpeg or a Premiere MCP.',
  maya: 'Agents run Maya Python without its window: scenes, animation, renders, exports.',
  houdini: 'Agents run Houdini Python (hython): networks, simulations, renders.',
  painter: 'Agents open it with remote scripting on, for a Substance Painter MCP.',
  designer: 'Agents render .sbsar materials to texture maps with its sbsrender.',
  resolve: 'Add the DaVinci Resolve MCP to let agents edit timelines (Studio only).',
  openscad: 'Agents turn OpenSCAD models into STL, 3MF and other files.',
  prusaslicer: 'Agents slice models into G-code with it.',
  nvidiasmi: 'Agents check how busy the graphics cards are.',
  nvtt: 'Agents compress textures into DDS files.',
  handbrake: 'Agents convert and shrink videos with its presets (needs the free HandBrakeCLI).',
  handbrakecli: 'Agents convert and shrink videos with HandBrake presets.',
  imagemagick: 'Agents resize, convert and batch-edit images with it.',
  gimp: 'Add the GIMP MCP server to let agents edit in GIMP.',
  audacity: 'The Audacity MCP server needs Audacity 3 (Audacity 4 has no scripting yet).',
  gigapixel: 'For AI upscaling by agents, add the Topaz MCP server (uses Topaz cloud credits).',
  photoshop: 'Agents run ExtendScript in it.',
  aftereffects: 'Agents run ExtendScript in it.',
  ffmpeg: 'Agents cut, convert and inspect video and audio.',
  chrome: 'open_url can target it; add the Playwright MCP for full control.',
};
const CLI: Partial<Record<string, string>> = {
  claude: 'claude',
  hermes: 'hermes',
  pi: 'pi',
  omp: 'omp',
  openclaw: 'openclaw',
  opencode: 'opencode',
  orca: 'orca',
  gh: 'gh',
  python: 'python',
};

/** "v1.2 · running", or "installed · starting…" while it opens. */
export const progState = (p: Pick<ProgramInfo, 'version' | 'cli' | 'running'>, starting = false): string =>
  [
    p.version ? `v${p.version}` : p.cli && !starting ? 'command line' : 'installed',
    starting ? ' · starting…' : p.running ? ' · running' : '',
  ].join('');

async function openCli(p: ProgramInfo): Promise<void> {
  const t = await attempt(() =>
    rpc.terminals.create({
      kind: 'command',
      // (on Linux Orca's command is orca-ide, found by the scan: bare orca is the screen reader there)
      command: p.id === 'orca' && p.exe && /orca-ide$/i.test(p.exe) ? p.exe : CLI[p.id],
      args: p.id === 'orca' ? ['status'] : p.id === 'openclaw' ? ['tui'] : [],
    }),
  );
  if (t) navigate(`#/terminals/${t.id}`);
}

export function ProgramsTab() {
  const [progs, setProgs] = useState<ProgramInfo[] | null>(null);
  const [comfy, setComfy] = useState<ComfyInfo | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  // programs asked to start and not seen open yet
  const [starting, setStarting] = useState<Set<string>>(new Set());
  // brand marks are drawn in their own colour, so they are redrawn when the page changes between light and dark
  const [themeTick, setThemeTick] = useState(0);
  useEffect(() => onThemeChange(() => setThemeTick((n) => n + 1)), []);
  const load = useCallback(
    (force = false) =>
      Promise.all([rpc.programs.list(force ? { force: '1' } : {}), rpc.comfyui.status().catch(() => null)])
        .then(([p, c]) => (setProgs(p), setComfy(c)))
        .catch((e: unknown) => setFailed(e instanceof Error ? e.message : String(e))),
    [],
  );
  useEffect(() => void load(), [load]);
  // a program opened or closed (the server checks every few seconds)
  useServerEvents((ev) => {
    if (ev.type !== 'programs') return;
    void rpc.programs
      .list({})
      .then((p) => {
        setProgs(p);
        setStarting((s) => new Set([...s].filter((id) => !p.find((x) => x.id === id)?.running)));
      })
      .catch(() => {});
  });

  if (failed)
    return (
      <Plate className="rounded-box p-6">
        <p className="text-red">Something went wrong: {failed}</p>
      </Plate>
    );
  if (!progs) return <p className="text-dim">Looking around this PC…</p>;

  const start = async (p: ProgramInfo) => {
    const r = await attempt(
      () => rpc.programs.launch({ program: p.id }),
      (x) => x.message,
    );
    // already open: no "programs" event will come to clear "starting…"
    if (r && !p.running) setStarting((s) => new Set(s).add(p.id));
  };
  const missing = progs.filter((p) => !p.installed).map((p) => p.name);
  return (
    <>
      <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
        <p className="lede m-0 max-w-[68ch]">{`Found ${progs.filter((p) => p.installed).length} programs. Agents can use the ones with tools; you can start any of them from here.`}</p>
        <Button variant="ghost" size="small" onClick={() => void load(true)}>
          Scan again
        </Button>
      </div>
      {comfy ? <ComfyPanel comfy={comfy} rescan={() => void load(true)} /> : null}
      {CATS.map(([cat, label]) => {
        const list = progs.filter((p) => p.category === cat && p.installed);
        if (!list.length) return null;
        return (
          <Section key={cat} className="mt-10" headingClassName="section" title={label}>
            {list.map((p) => {
              const isStarting = starting.has(p.id);
              return (
                <div key={p.id} data-prog={p.id}>
                  <Row
                    title={
                      <span className="flex flex-wrap items-center gap-2.5">
                        <span className="avatar size-8 after:hidden">
                          <DomNode
                            as="span"
                            className="dom-contents"
                            make={() => programIcon(p.id, p.name, 20)}
                            deps={[p.id, themeTick]}
                          />
                        </span>
                        <span>{p.name}</span>
                        <Dot tone={p.running ? 'on' : isStarting ? 'busy' : 'off'} />
                      </span>
                    }
                    description={
                      // (under its name, not under its mark)
                      <span className="-mt-1 block pl-[42px]">
                        <span className="hint prog-state">{progState(p, isStarting)}</span>
                        {ABOUT[p.id] ? <span className="mt-1 block">{ABOUT[p.id]}</span> : null}
                      </span>
                    }
                  >
                    {p.actions.includes('launch') || (!p.cli && p.exe) ? (
                      <Button variant="ghost" size="small" onClick={() => void start(p)}>
                        Start
                      </Button>
                    ) : null}
                    {p.serviceUrl ? (
                      <ButtonLink variant="ghost" size="small" href={p.serviceUrl} target="_blank" rel="noopener">
                        Open
                      </ButtonLink>
                    ) : null}
                    {p.actions.includes('terminal') ? (
                      <Button variant="ghost" size="small" onClick={() => void openCli(p)}>
                        Terminal
                      </Button>
                    ) : null}
                  </Row>
                </div>
              );
            })}
          </Section>
        );
      })}
      <Section className="mt-10" headingClassName="section" title="Not found">
        <div className="px-5 py-4 text-[13px] leading-normal text-dim">
          {missing.length ? `${missing.join(', ')}.` : 'Everything in the catalog was found.'} Set custom paths in
          Settings.
        </div>
      </Section>
      <Section className="mt-10" headingClassName="section" title="All apps (Start Menu)">
        <AllApps />
      </Section>
    </>
  );
}

function AllApps() {
  const [apps, setApps] = useState<StartMenuApp[] | null>(null);
  const [query, setQuery] = useState('');
  useEffect(
    () =>
      void rpc.programs
        .all()
        .then(setApps)
        .catch(() => setApps([])),
    [],
  );
  if (!apps) return null;
  if (!apps.length) return <PanelNote>No Start Menu apps on this computer.</PanelNote>;
  const ql = query.toLowerCase();
  const shown = apps
    .filter((a) => !ql || a.name.toLowerCase().includes(ql) || a.folder.toLowerCase().includes(ql))
    .slice(0, 120);
  return (
    <div className="prog-apps">
      <div className="px-5 py-4">
        <SearchBox
          className="max-w-[420px]"
          placeholder={`Search ${apps.length} apps`}
          label="Search the Start Menu apps"
          value={query}
          onChange={setQuery}
        />
      </div>
      <div className="divide-y divide-line border-t border-line">
        {!shown.length ? <PanelNote>{`No app matches "${query.trim()}".`}</PanelNote> : null}
        {shown.map((a) => (
          <Row
            key={a.shortcut || a.name}
            title={<span className="prog-app-name">{a.name}</span>}
            description={a.folder || undefined}
          >
            <Button
              variant="ghost"
              size="tiny"
              onClick={() =>
                void attempt(
                  () => rpc.programs.launch({ program: a.name }),
                  (r) => r.message,
                )
              }
            >
              Start
            </Button>
          </Row>
        ))}
      </div>
    </div>
  );
}

function ComfyPanel({ comfy, rescan }: { comfy: ComfyInfo; rescan: () => void }) {
  const st = comfy.status;
  const [workflow, setWorkflow] = useState(comfy.workflows[0]?.name || '');
  const [prompt, setPrompt] = useState('');
  const [running, setRunning] = useState(false);
  const [images, setImages] = useState<string[]>([]);
  const run = async () => {
    setRunning(true);
    const r = await attempt(() => rpc.comfyui.run({ workflow, prompt: prompt || undefined }));
    setRunning(false);
    if (r) {
      setImages(r.files.filter((f) => f.kind === 'images').map((f) => f.url));
      if (r.warnings?.length) toast(r.warnings.join(' '), 'warn', 8000);
    }
  };
  const device = st.devices?.[0];
  return (
    <Section
      title={
        <span className="flex items-center gap-2">
          <img
            className="app-icon"
            src={appIconUrl('comfyui')!}
            width={20}
            height={20}
            alt=""
            style={appIconStyle('comfyui', 20)}
          />{' '}
          ComfyUI
        </span>
      }
      action={
        !st.running ? (
          <Button
            size="small"
            onClick={() =>
              void attempt(() => rpc.comfyui.start(), 'Starting ComfyUI… give it a minute').then(() =>
                setTimeout(rescan, 20000),
              )
            }
          >
            Start ComfyUI
          </Button>
        ) : (
          <ButtonLink variant="ghost" size="small" href={st.url} target="_blank" rel="noopener">
            Open ComfyUI
          </ButtonLink>
        )
      }
    >
      <div className="flex flex-wrap gap-2 px-5 py-4">
        <Pill tone={st.running ? 'ok' : 'dim'}>{st.running ? `running · ${st.url}` : 'not running'}</Pill>
        {device ? (
          <Pill>{`${device.name.replace(/^cuda:\d+\s*/, '').slice(0, 40)} · ${device.vramFreeGB}/${device.vramTotalGB} GB free`}</Pill>
        ) : null}
      </div>
      {comfy.workflows.length ? (
        <div className="flex flex-col gap-4 px-5 py-4">
          <div className="grid grid-cols-2 gap-4 max-md:grid-cols-1">
            <Field label="Workflow">
              <SelectControl
                aria-label="Workflow"
                value={workflow}
                onChange={setWorkflow}
                options={comfy.workflows.map((w) => ({ value: w.name, label: w.name }))}
              />
            </Field>
            <div />
          </div>
          <textarea
            rows={2}
            aria-label="Prompt"
            placeholder="Prompt (replaces the positive prompt in the workflow)"
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
          />
          <div className="flex flex-wrap items-center gap-3">
            <Button disabled={running} onClick={() => void run()}>
              {running ? 'Running…' : 'Run'}
            </Button>
            <span className="hint">
              {st.running
                ? 'Images appear below. Agents with the ComfyUI tools can do the same.'
                : 'Start ComfyUI first.'}
            </span>
          </div>
          <div className="tool-images">
            {images.map((url) => (
              <button
                key={url}
                type="button"
                className="img-button"
                aria-label="Show the image big"
                onClick={() => lightbox(url)}
              >
                <img src={url} alt="" />
              </button>
            ))}
          </div>
        </div>
      ) : (
        <p className="hint m-0 px-5 py-4">
          No saved workflows found. Save one in ComfyUI (Workflow &gt; Save), or drop an API-format JSON into the
          dashboard data/comfy-workflows folder.
        </p>
      )}
    </Section>
  );
}

export const title = () => 'Programs';
export const { render, unmount } = reactPage(() => <ProgramsTab />);
