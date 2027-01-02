// The World panel on the Station (voxel look): the world's WORLD.md and its history, what is built and the
// prefabs, the look (time of day, weather, glow, lights, effects, who is off the map), and which world this
// project shows. The world picker also opens on its own from the project menu (openWorldPicker).
// From here you can also save a picture of what you see, export objects, prefabs or the world as files
// (.glb, .vox: they go to Artifacts), and take prefabs from the shared prefab library or share one to it.
import { useCallback, useEffect, useState } from 'react';
import type { ReactNode } from 'react';
import { Slider } from '@base-ui/react/slider';
import { ago, attempt, confirmBox, md, modal, promptBox, refreshSoon, state, toast } from '../core.ts';
import { rpc } from '../client/rpc.ts';
import { DomNode, Icon, mountReact, useServerEvents } from '../ui/react.tsx';
import { Pill } from '../ui/marks.tsx';
import { Chips, SearchBox, Tabs } from '../ui/controls.tsx';
import { Button, IconButton } from '../ui/button.tsx';
import { Plate } from '../ui/surface.tsx';
import { canTakePicture, takePicture } from '../voxel/picture.ts';
import type {
  ServerEvent,
  ShownWorld,
  VoxelObjectMeta,
  VoxelPrefabMeta,
  WorldEnvironment,
  WorldListing,
  WorldMdInfo,
  WorldSkins,
} from '../../shared/types.ts';

type WorldAnswer = ShownWorld & { fromProjectName?: string };
type PrefabRow = VoxelPrefabMeta & { uses: { in: string[]; copies: number } | null };
interface MdVersion {
  id: string;
  at: number;
  by: string;
  note?: string;
  chars: number;
}
interface Change {
  at: number;
  by: string;
  what: string;
}
/** A prefab in the shared library (GET /prefab-library). */
interface LibraryRow {
  id: string;
  name: string;
  description: string;
  tags: string[];
  by: string;
  fromWorld: string;
  size: [number, number, number];
  voxels: number;
  createdAt: number;
}
type Tab = 'md' | 'built' | 'look' | 'world';

const WORLD_EVENTS = new Set(['world', 'world-md', 'project']);
const SECTION = 'mt-6 mb-2 text-[12px] leading-[normal] font-medium text-dim';
const ROW = 'flex items-center gap-2 rounded-ctl px-2.5 py-1.75 text-[13px]';
const ROW_META = 'text-[11.5px] text-faint';
const ICON_BTN = 'flex-none';
const BY: Record<string, string> = { you: 'you', brain: 'the Brain', agent: 'an agent' };

/** GET /world, again whenever the world changes. */
function useWorld(): { shown: WorldAnswer | null; reload: () => void } {
  const [shown, setShown] = useState<WorldAnswer | null>(null);
  const reload = useCallback(() => {
    void rpc.world
      .shown()
      .then(setShown)
      .catch(() => setShown({ world: null, how: 'none' }));
  }, []);
  useEffect(reload, [reload]);
  useServerEvents((ev: ServerEvent) => WORLD_EVENTS.has(ev.type) && reload());
  return { shown, reload };
}

const voxels = (o: { volumes: { count: number }[] }) => o.volumes.reduce((n, v) => n + v.count, 0);
const fmt = (n: number) => n.toLocaleString('en-US');
/** Files out of the world, into Artifacts: the whole world, or one object or prefab, as .glb or .vox. */
async function exportIt(
  what: 'object' | 'prefab' | 'world',
  format: 'glb' | 'vox',
  name: string,
  id?: string,
): Promise<void> {
  const r = await attempt(() => rpc.world.export({ what, id, format }));
  if (r)
    toast(
      `Saved ${name} to Artifacts${r.paths.length > 1 ? ` (${r.paths.length} files, one per voxel size)` : ''}${r.note ? `. ${r.note}` : ''}`,
    );
}

/** A picture of what you see on the Station, into Artifacts. */
async function savePicture(name: string): Promise<void> {
  let image: string | null = null;
  try {
    image = takePicture(1600);
  } catch {
    image = null;
  }
  if (!image) {
    toast('A picture needs the Station open in the voxel look.', 'warn');
    return;
  }
  const r = await attempt(() => rpc.world.picture({ image, name }));
  if (r) toast('Saved a picture to Artifacts');
}

/** Export one thing: a small button that opens its two formats. */
function ExportButtons({ what, id, name }: { what: 'object' | 'prefab'; id: string; name: string }) {
  const [open, setOpen] = useState(false);
  if (!open)
    return (
      <IconButton
        variant="inset"
        className={ICON_BTN}
        title={`Export ${name}`}
        aria-label={`Export ${name}`}
        onClick={() => setOpen(true)}
      >
        <Icon name="download" size={13} />
      </IconButton>
    );
  return (
    <span className="flex flex-none items-center gap-1">
      <Button
        variant="ghost"
        size="tiny"
        title="A 3D model for Blender, game engines and the web"
        onClick={() => (setOpen(false), void exportIt(what, 'glb', `"${name}"`, id))}
      >
        3D model
      </Button>
      <Button
        variant="ghost"
        size="tiny"
        title="A MagicaVoxel file"
        onClick={() => (setOpen(false), void exportIt(what, 'vox', `"${name}"`, id))}
      >
        .vox
      </Button>
    </span>
  );
}

const howText = (s: WorldAnswer): string =>
  s.how === 'own'
    ? 'This project’s own world.'
    : s.how === 'shared'
      ? `Shared with ${s.fromProjectName || 'another project'}: changes show there too.`
      : s.how === 'carried'
        ? `Carried over from ${s.fromProjectName || 'another project'}: the first build here makes this project its own copy.`
        : 'No world yet: the first build starts one.';

/** The panel in the Station's side panel. teamName names a team by id (for who is off the map). */
export function WorldPanel({
  onClose,
  teamName,
}: {
  onClose: () => void;
  teamName?: (id: string) => string | undefined;
}) {
  const { shown, reload } = useWorld();
  const [tab, setTab] = useState<Tab>('md');
  const w = shown?.world || null;
  return (
    <>
      <div className="flex items-center gap-3 px-5 pt-5 pb-2">
        <span className="glass-plate grid size-8 flex-none place-items-center rounded-ctl text-accent">
          <Icon name="globe" size={16} />
        </span>
        <div className="min-w-0 flex-1">
          <div className="st-panel-title font-brand text-[17px] leading-[1.25] font-semibold tracking-[0.01em]">
            {w?.name || 'World'}
          </div>
          <div className="hint truncate">{shown ? howText(shown) : 'Loading…'}</div>
        </div>
        {w && canTakePicture() ? (
          <IconButton
            variant="inset"
            className="world-picture"
            onClick={() => void savePicture(w.name)}
            title="Save a picture of what you see to Artifacts"
            aria-label="Save a picture"
          >
            <Icon name="image" size={15} />
          </IconButton>
        ) : null}
        <IconButton variant="inset" onClick={onClose} aria-label="Close">
          <Icon name="x" size={15} />
        </IconButton>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-5 pt-4 pb-6 [mask-image:linear-gradient(to_bottom,transparent_0,#000_12px,#000_calc(100%-18px),transparent_100%)]">
        <Tabs
          label="World"
          value={tab}
          onChange={setTab}
          tabs={[
            { value: 'md', label: 'WORLD.md' },
            { value: 'built', label: 'Built' },
            { value: 'look', label: 'Look' },
            { value: 'world', label: 'World' },
          ]}
          panelClassName="pt-3"
        >
          {!shown ? (
            <p className="hint">Loading…</p>
          ) : tab === 'md' ? (
            <MdTab shown={shown} />
          ) : tab === 'built' ? (
            <BuiltTab shown={shown} reload={reload} />
          ) : tab === 'look' ? (
            <LookTab shown={shown} teamName={teamName} />
          ) : (
            <WorldPicker shown={shown} reload={reload} />
          )}
        </Tabs>
      </div>
    </>
  );
}

// ---------- WORLD.md ----------
function MdTab({ shown }: { shown: WorldAnswer }) {
  const [info, setInfo] = useState<WorldMdInfo | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  // the world the draft was opened in: the picker can switch worlds while you type
  const [draftOf, setDraftOf] = useState('');
  const [versions, setVersions] = useState<MdVersion[] | null>(null);
  const load = useCallback(() => {
    void rpc.world.md
      .get()
      .then(setInfo)
      .catch(() => setInfo(null));
  }, []);
  useEffect(load, [load, shown.world?.id, shown.world?.updatedAt]);
  useEffect(() => setVersions(null), [shown.world?.id]);
  const otherWorld = editing !== null && !!info && info.worldId !== draftOf;
  useServerEvents((ev) => ev.type === 'world-md' && editing === null && load());
  if (!shown.world)
    return (
      <p className="hint">
        There is no world yet. Once something is built, its WORLD.md is here: what the world is, its look, places and
        characters.
      </p>
    );
  const save = async () => {
    if (editing === null) return;
    // never over another world's WORLD.md
    const now = await rpc.world.md.get().catch(() => null);
    if (!now || now.worldId !== draftOf) {
      if (now) setInfo(now);
      toast('This edit was for another world, so it wasn’t saved. Copy what you need, then press Cancel.', 'warn');
      return;
    }
    const r = await attempt(() => rpc.world.md.save({ text: editing }), 'Saved WORLD.md');
    if (r) {
      setInfo(r);
      setEditing(null);
    }
  };
  const showVersions = async () =>
    setVersions(versions ? null : await rpc.world.md.versions().catch((): MdVersion[] => []));
  const view = async (v: MdVersion) => {
    const full = await attempt(() => rpc.world.md.version({ vid: v.id }));
    if (full) modal({ title: `WORLD.md from ${new Date(v.at).toLocaleString()}`, body: md(full.item.text) });
  };
  const restore = async (v: MdVersion) => {
    if (
      !(await confirmBox(
        `Bring back the WORLD.md from ${new Date(v.at).toLocaleString()}? The one there now is kept in the history.`,
        { ok: 'Bring it back' },
      ))
    )
      return;
    const r = await attempt(() => rpc.world.md.restore({ vid: v.id }), 'Brought the earlier WORLD.md back');
    if (r) {
      setInfo(r);
      setVersions(await rpc.world.md.versions().catch((): MdVersion[] => []));
    }
  };
  return (
    <div className="world-md flex flex-col gap-2.5">
      <p className="hint">
        What this world is: its theme and meaning, look, feel, places and characters. Every builder reads it before
        building and keeps it up to date.
        {shown.how === 'carried' ? ' Saving a change makes this world the project’s own copy.' : ''}
      </p>
      {editing === null ? (
        <>
          <div className="flex flex-wrap items-center gap-1.5">
            <Button
              size="small"
              onClick={() => {
                setDraftOf(info?.worldId || '');
                setEditing(info?.text || '');
              }}
              disabled={!info}
            >
              <Icon name="pencil" size={13} /> Edit
            </Button>
            <Button variant="ghost" size="small" onClick={() => void showVersions()} aria-pressed={!!versions}>
              <Icon name="history" size={13} /> History
            </Button>
            {info?.updatedAt ? <span className={ROW_META}>changed {ago(info.updatedAt)}</span> : null}
          </div>
          {versions ? (
            <div className="flex flex-col gap-1">
              {versions.length ? null : <p className="hint">No earlier versions yet.</p>}
              {versions.map((v) => (
                <Plate key={v.id} className={ROW}>
                  <span className="min-w-0 flex-1">
                    {new Date(v.at).toLocaleString()}{' '}
                    <span className={ROW_META}>
                      by {BY[v.by] || v.by} · {fmt(v.chars)} characters
                    </span>
                  </span>
                  <Button variant="ghost" size="tiny" onClick={() => void view(v)}>
                    View
                  </Button>
                  <Button variant="ghost" size="tiny" onClick={() => void restore(v)}>
                    Restore
                  </Button>
                </Plate>
              ))}
            </div>
          ) : null}
          {info ? (
            <DomNode className="md text-[13px]" make={() => md(info.text)} deps={[info.text]} />
          ) : (
            <p className="hint">Loading…</p>
          )}
        </>
      ) : (
        <>
          {otherWorld ? (
            <p className="hint text-amber">
              The world shown changed while you were editing. This text was for the other world, so it can’t be saved
              here.
            </p>
          ) : null}
          <textarea
            className="code min-h-80 w-full resize-y leading-[1.55]"
            spellCheck={false}
            value={editing}
            aria-label="WORLD.md"
            onChange={(e) => setEditing(e.target.value)}
            onKeyDown={(e) => {
              if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
                e.preventDefault();
                void save();
              }
            }}
          />
          <div className="flex items-center gap-1.5">
            <Button size="small" onClick={() => void save()} disabled={editing === info?.text || otherWorld}>
              Save
            </Button>
            <Button variant="ghost" size="small" onClick={() => setEditing(null)}>
              Cancel
            </Button>
            <span className={`ml-auto ${ROW_META}`}>
              {fmt(editing.length)} / {fmt(info?.max || 50000)}
            </span>
          </div>
        </>
      )}
    </div>
  );
}

// ---------- Built: objects, prefabs, recent changes ----------
function BuiltTab({ shown, reload }: { shown: WorldAnswer; reload: () => void }) {
  const w = shown.world;
  const [prefabs, setPrefabs] = useState<PrefabRow[]>([]);
  const [changes, setChanges] = useState<Change[]>([]);
  const [library, setLibrary] = useState(false);
  const load = useCallback(() => {
    void rpc.world.prefabs
      .list()
      .then(setPrefabs)
      .catch(() => setPrefabs([]));
    void rpc.world
      .changes()
      .then(setChanges)
      .catch(() => setChanges([]));
  }, []);
  useEffect(load, [load, w?.updatedAt]);
  if (!w)
    return (
      <p className="hint">Nothing built yet. Ask the Brain for a world, or give an agent the Voxel world tools.</p>
    );
  const groups = new Map<string, VoxelObjectMeta[]>();
  for (const o of w.objects) groups.set(o.by.name, [...(groups.get(o.by.name) || []), o]);
  const hide = (o: VoxelObjectMeta) =>
    attempt(() => rpc.world.changeObject({ oid: o.id, hidden: !o.hidden })).then(reload);
  const remove = async (o: VoxelObjectMeta) => {
    if (
      !(await confirmBox(`Delete "${o.name}"? It can be brought back with "Undo the last change".`, {
        ok: 'Delete',
        danger: true,
      }))
    )
      return;
    await attempt(() => rpc.world.removeObject({ oid: o.id }), `Deleted "${o.name}"`);
    reload();
  };
  const removePrefab = async (p: PrefabRow) => {
    if (!(await confirmBox(`Delete the prefab "${p.name}"?`, { ok: 'Delete', danger: true }))) return;
    await attempt(() => rpc.world.prefabs.remove({ pid: p.id }), `Deleted the prefab "${p.name}"`);
    load();
  };
  const publish = async (p: PrefabRow) => {
    const r = await attempt(() => rpc.world.prefabs.publish({ pid: p.id }));
    if (r) toast(r.text);
  };
  const undo = async () => {
    const r = await attempt(() => rpc.world.undo({ anyone: true }));
    if (r) toast(r.text);
    reload();
    load();
  };
  return (
    <div className="world-built">
      <div className="flex items-center gap-2">
        <span className="hint flex-1">
          {fmt(w.objects.length)} objects · {fmt(w.objects.reduce((n, o) => n + voxels(o), 0))} voxels ·{' '}
          {fmt(w.objects.reduce((n, o) => n + (o.instances || 0), 0))} placed copies
        </span>
        <Button variant="ghost" size="small" onClick={() => void undo()} disabled={!changes.length}>
          <Icon name="rotate-ccw" size={13} /> Undo the last change
        </Button>
      </div>
      {[...groups].map(([who, list]) => (
        <div key={who}>
          <div className={SECTION}>Built by {who}</div>
          <div className="flex flex-col gap-1">
            {list.map((o) => (
              <Plate key={o.id} className={`${ROW} ${o.hidden ? 'opacity-55' : ''}`}>
                <span className="min-w-0 flex-1 truncate">
                  {o.name}{' '}
                  <span className={ROW_META}>
                    {fmt(voxels(o))} voxels{o.instances ? ` · ${fmt(o.instances)} copies` : ''} · {ago(o.updatedAt)}
                  </span>
                </span>
                <Button variant="ghost" size="tiny" onClick={() => void hide(o)}>
                  {o.hidden ? 'Show' : 'Hide'}
                </Button>
                <ExportButtons what="object" id={o.id} name={o.name} />
                <IconButton
                  variant="inset"
                  className={ICON_BTN}
                  title={`Delete ${o.name}`}
                  aria-label={`Delete ${o.name}`}
                  onClick={() => void remove(o)}
                >
                  <Icon name="trash-2" size={13} />
                </IconButton>
              </Plate>
            ))}
          </div>
        </div>
      ))}
      <div className="flex items-center">
        <div className={`${SECTION} flex-1`}>Prefabs</div>
        <Button
          variant="ghost"
          size="tiny"
          className="mt-3"
          onClick={() => setLibrary(!library)}
          aria-pressed={library}
        >
          <Icon name="library-big" size={12} /> Library
        </Button>
      </div>
      {library ? <LibraryView onTaken={load} /> : null}
      {prefabs.length ? null : (
        <p className="hint">
          No prefabs yet. Builders make the small things there are many of (people, trees, lamps) once, then place
          copies.
        </p>
      )}
      <div className="flex flex-col gap-1">
        {prefabs.map((p) => (
          <Plate key={p.id} className={ROW}>
            <span className="min-w-0 flex-1">
              <span className="block truncate">
                {p.name} <span className={ROW_META}>by {p.by.name}</span>
              </span>
              <span className={`block truncate ${ROW_META}`}>
                {p.description || 'no description'} · {p.size.join('×')} ·{' '}
                {p.uses ? `${fmt(p.uses.copies)} copies in ${p.uses.in.join(', ')}` : 'not placed'}
              </span>
            </span>
            <IconButton
              variant="inset"
              className={ICON_BTN}
              title="Share to the library: every project can take it"
              aria-label={`Share ${p.name} to the library`}
              onClick={() => void publish(p)}
            >
              <Icon name="upload" size={13} />
            </IconButton>
            <ExportButtons what="prefab" id={p.id} name={p.name} />
            {p.uses ? null : (
              <IconButton
                variant="inset"
                className={ICON_BTN}
                title={`Delete ${p.name}`}
                aria-label={`Delete ${p.name}`}
                onClick={() => void removePrefab(p)}
              >
                <Icon name="trash-2" size={13} />
              </IconButton>
            )}
          </Plate>
        ))}
      </div>
      <div className={SECTION}>Recent changes</div>
      {changes.length ? null : <p className="hint">Nothing yet.</p>}
      <div className="flex flex-col gap-0.5 text-[12.5px]">
        {changes.slice(0, 12).map((c, i) => (
          <div key={`${c.at}-${i}`} className="flex gap-2">
            <span className={`w-16 flex-none ${ROW_META}`}>{ago(c.at)}</span>
            <span className="min-w-0 flex-1">
              {c.by} {c.what}
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}

/** The shared prefab library: search it, and take a prefab into this world. */
function LibraryView({ onTaken }: { onTaken: () => void }) {
  const [q, setQ] = useState('');
  const [rows, setRows] = useState<LibraryRow[] | null>(null);
  useEffect(() => {
    const t = setTimeout(() => {
      void rpc.world.prefabs
        .library({ q: q.trim() })
        .then(setRows)
        .catch(() => setRows([]));
    }, 200);
    return () => clearTimeout(t);
  }, [q]);
  const take = async (r: LibraryRow) => {
    const p = await attempt(() => rpc.world.prefabs.import({ name: r.name }));
    if (p) {
      toast(`Took "${r.name}" into this world${p.name !== r.name ? ` as "${p.name}"` : ''}`);
      onTaken();
    }
  };
  return (
    <div className="world-library mb-2 flex flex-col gap-1.5 rounded-box border border-line-2 p-2">
      <p className="hint">Prefabs shared from every project. Take one into this world to place copies of it.</p>
      <SearchBox placeholder="Search the library" label="Search the library" value={q} onChange={setQ} />
      {!rows ? (
        <p className="hint">Loading…</p>
      ) : rows.length ? null : (
        <p className="hint">
          {q ? 'Nothing matches.' : 'The library is empty. Share a prefab to it with its upload button.'}
        </p>
      )}
      {(rows || []).map((r) => (
        <Plate key={r.id} className={ROW}>
          <span className="min-w-0 flex-1">
            <span className="block truncate">
              {r.name}{' '}
              <span className={ROW_META}>
                by {r.by} · from {r.fromWorld}
              </span>
            </span>
            <span className={`block truncate ${ROW_META}`}>
              {r.description || 'no description'} · {r.size.join('×')} · {fmt(r.voxels)} voxels
            </span>
          </span>
          <Button variant="ghost" size="tiny" onClick={() => void take(r)}>
            Take into this world
          </Button>
        </Plate>
      ))}
    </div>
  );
}

// ---------- Look ----------
const PRESETS = [
  { value: 'station', label: 'Station' },
  { value: 'day', label: 'Day' },
  { value: 'golden', label: 'Golden hour' },
  { value: 'dusk', label: 'Dusk' },
  { value: 'night', label: 'Night' },
  { value: 'overcast', label: 'Overcast' },
  { value: 'snow', label: 'Snowy' },
] as const;
const WEATHER = [
  { value: 'none', label: 'Clear' },
  { value: 'snow', label: 'Snow' },
  { value: 'rain', label: 'Rain' },
  { value: 'petals', label: 'Petals' },
  { value: 'leaves', label: 'Leaves' },
  { value: 'dust', label: 'Dust' },
] as const;

function LookSlider({
  label,
  value,
  max,
  step,
  onCommit,
}: {
  label: string;
  value: number;
  max: number;
  step: number;
  onCommit: (v: number) => void;
}) {
  const [v, setV] = useState(value);
  useEffect(() => setV(value), [value]);
  return (
    <div className="mt-2.5 flex items-center gap-3">
      <span className="w-28 flex-none text-[12.5px] text-dim">{label}</span>
      <Slider.Root
        className="flex-1"
        min={0}
        max={max}
        step={step}
        value={v}
        onValueChange={(n) => setV(Array.isArray(n) ? n[0] : n)}
        onValueCommitted={(n) => onCommit(Array.isArray(n) ? n[0] : n)}
      >
        <Slider.Control className="flex h-5 cursor-pointer touch-none items-center">
          <Slider.Track className="relative h-1 flex-1 rounded-[2px] bg-line-2">
            <Slider.Indicator className="rounded-[2px] bg-accent" />
            <Slider.Thumb
              className="size-3.5 rounded-full bg-accent has-focus-visible:outline has-focus-visible:outline-offset-3 has-focus-visible:outline-accent"
              aria-label={label}
            />
          </Slider.Track>
        </Slider.Control>
      </Slider.Root>
      <span className="w-9 flex-none text-right text-[12px] tabular-nums text-dim">{v.toFixed(2)}</span>
    </div>
  );
}

function LookTab({ shown, teamName }: { shown: WorldAnswer; teamName?: (id: string) => string | undefined }) {
  const w = shown.world;
  if (!w)
    return (
      <p className="hint">
        There is no world yet: its look (time of day, weather, lights) shows here once something is built.
      </p>
    );
  const env: WorldEnvironment = w.environment;
  const setEnv = (fields: Record<string, unknown>) => attempt(() => rpc.world.environment(fields));
  const removeLight = (id: string, name: string) =>
    attempt(() => rpc.world.removeLight({ lid: id }), `Took the light "${name}" away`);
  const removeEffect = (id: string, name: string) =>
    attempt(() => rpc.world.removeEffect({ eid: id }), `Took "${name}" away`);
  return (
    <div className="world-look">
      <div className={SECTION}>Time of day</div>
      <Chips label="Time of day" options={PRESETS} value={env.preset} onChange={(preset) => void setEnv({ preset })} />
      <div className={SECTION}>Weather</div>
      <Chips
        label="Weather"
        options={WEATHER}
        value={env.weather || 'none'}
        onChange={(weather) => void setEnv({ weather })}
      />
      <LookSlider label="Glow" value={env.bloom} max={2} step={0.05} onCommit={(bloom) => void setEnv({ bloom })} />
      <LookSlider
        label="Miniature blur"
        value={env.tiltShift}
        max={1}
        step={0.05}
        onCommit={(tiltShift) => void setEnv({ tiltShift })}
      />
      <div className={SECTION}>Lights</div>
      {w.lights.length ? null : (
        <p className="hint">
          None put up. Glowing things (lanterns, windows, signs) light their surroundings by themselves.
        </p>
      )}
      <div className="flex flex-col gap-1">
        {w.lights.map((l) => (
          <Plate key={l.id} className={ROW}>
            <span
              className="size-3 flex-none rounded-full"
              style={{ background: l.color, boxShadow: `0 0 8px ${l.color}` }}
            />
            <span className="min-w-0 flex-1 truncate">
              {l.name}{' '}
              <span className={ROW_META}>
                {l.kind} · by {l.by.name}
              </span>
            </span>
            <IconButton
              variant="inset"
              className={ICON_BTN}
              title={`Take ${l.name} away`}
              aria-label={`Take ${l.name} away`}
              onClick={() => void removeLight(l.id, l.name)}
            >
              <Icon name="trash-2" size={13} />
            </IconButton>
          </Plate>
        ))}
      </div>
      <div className={SECTION}>Effects</div>
      {w.effects.length ? null : <p className="hint">No petals, fireflies, smoke or birds yet.</p>}
      <div className="flex flex-col gap-1">
        {w.effects.map((e) => (
          <Plate key={e.id} className={ROW}>
            <span className="min-w-0 flex-1 truncate">
              {e.name}{' '}
              <span className={ROW_META}>
                {e.kind} · by {e.by.name}
              </span>
            </span>
            <IconButton
              variant="inset"
              className={ICON_BTN}
              title={`Take ${e.name} away`}
              aria-label={`Take ${e.name} away`}
              onClick={() => void removeEffect(e.id, e.name)}
            >
              <Icon name="trash-2" size={13} />
            </IconButton>
          </Plate>
        ))}
      </div>
      <Dressed skins={w.skins} teamName={teamName} />
    </div>
  );
}

/** Who is dressed or off the map, with a way back. */
function Dressed({ skins, teamName }: { skins: WorldSkins; teamName?: (id: string) => string | undefined }) {
  const agents = state.data?.agents || [];
  const rows: {
    key: string;
    to: 'agent' | 'team' | 'brain';
    id?: string;
    name: string;
    hidden: boolean;
    noLabel: boolean;
  }[] = [];
  if (skins.brain)
    rows.push({
      key: 'brain',
      to: 'brain',
      name: 'The Brain',
      hidden: !!skins.brain.hidden,
      noLabel: skins.brain.label === false,
    });
  for (const [id, s] of Object.entries(skins.teams))
    rows.push({
      key: `t:${id}`,
      to: 'team',
      id,
      name: teamName?.(id) || 'A team of another project',
      hidden: !!s.hidden,
      noLabel: s.label === false,
    });
  for (const [id, s] of Object.entries(skins.agents))
    rows.push({
      key: `a:${id}`,
      to: 'agent',
      id,
      name: agents.find((a) => a.id === id)?.name || 'An agent of another project',
      hidden: !!s.hidden,
      noLabel: s.label === false,
    });
  const set = (r: (typeof rows)[number], fields: Record<string, unknown>, done: string) =>
    attempt(() => rpc.world.skins({ to: r.to, id: r.id, fields }), done);
  return (
    <>
      <div className={SECTION}>How the Brain, teams and agents look</div>
      {rows.length ? null : (
        <p className="hint">
          Everyone looks classic. Builders can give agents a form of their own (a person, an animal, a tree…) and dress
          team platforms and the Brain.
        </p>
      )}
      <div className="flex flex-col gap-1">
        {rows.map((r) => (
          <Plate key={r.key} className={ROW}>
            <span className="min-w-0 flex-1 truncate">
              {r.name}{' '}
              <span className={ROW_META}>
                {r.hidden ? 'off the map' : 'dressed'}
                {r.noLabel ? ' · no name label' : ''}
              </span>
            </span>
            {r.hidden || r.noLabel ? (
              <Button
                variant="ghost"
                size="tiny"
                onClick={() => void set(r, { hidden: false, label: true }, `${r.name} is back on the map`)}
              >
                Show on the map
              </Button>
            ) : null}
            <Button
              variant="ghost"
              size="tiny"
              onClick={() => void set(r, { clear: true }, `${r.name} looks classic again`)}
            >
              Look classic again
            </Button>
          </Plate>
        ))}
      </div>
    </>
  );
}

// ---------- which world this project shows ----------
export function WorldPicker({ shown, reload }: { shown: WorldAnswer; reload: () => void }) {
  const [worlds, setWorlds] = useState<WorldListing[] | null>(null);
  const load = useCallback(() => {
    void rpc.worlds
      .list()
      .then(setWorlds)
      .catch(() => setWorlds([]));
  }, []);
  useEffect(load, [load, shown.world?.id, shown.world?.updatedAt, shown.how]);
  const projects = state.data?.projects || [];
  const projectName = (id: string) => projects.find((p) => p.id === id)?.name || 'a removed project';
  const after = () => {
    reload();
    load();
    refreshSoon(0);
  };
  const choose = (mode: 'share' | 'copy' | 'new' | 'auto', worldId?: string, done?: string) =>
    attempt(() => rpc.worlds.choose({ worldId, mode }), done).then(after);
  const rename = async () => {
    if (!shown.world) return;
    const name = await promptBox('Name this world', { value: shown.world.name, label: 'Name' });
    if (name?.trim())
      await attempt(() => rpc.worlds.rename({ wid: shown.world!.id, name: name.trim() }), 'Renamed the world').then(
        after,
      );
  };
  const setDefault = (id: string | null) =>
    attempt(
      () => rpc.worlds.setDefault({ worldId: id }),
      id
        ? 'Projects without a world of their own now show this one'
        : 'Projects without a world of their own now show the most recently built one',
    ).then(after);
  const remove = async (l: WorldListing) => {
    if (
      !(await confirmBox(
        `Delete the world "${l.name}"? Its builds, prefabs and WORLD.md go for good: this can't be undone.`,
        { ok: 'Delete it', danger: true },
      ))
    )
      return;
    await attempt(() => rpc.worlds.remove({ wid: l.id }), `Deleted "${l.name}"`).then(after);
  };
  const newWorld = async () => {
    if (
      !(await confirmBox('Start a new empty world for this project? The world it shows now stays as it is.', {
        ok: 'New world',
      }))
    )
      return;
    await choose('new', undefined, 'This project has a new empty world');
  };
  return (
    <div className="world-picker">
      <p className="text-[13px]">{howText(shown)}</p>
      <div className="mt-2 flex flex-wrap gap-1.5">
        {shown.world && shown.how !== 'carried' ? (
          <Button variant="ghost" size="small" onClick={() => void rename()}>
            <Icon name="pencil" size={13} /> Rename it
          </Button>
        ) : null}
        <Button variant="ghost" size="small" onClick={() => void newWorld()}>
          <Icon name="plus" size={13} /> New empty world
        </Button>
        {shown.world?.built ? (
          <Button
            variant="ghost"
            size="small"
            onClick={() => void exportIt('world', 'glb', `"${shown.world!.name}"`)}
            title="The whole world as a 3D model (.glb), saved to Artifacts"
          >
            <Icon name="download" size={13} /> Export the whole world
          </Button>
        ) : null}
        <Button
          variant="ghost"
          size="small"
          onClick={() => void choose('auto', undefined, 'Back to its own world, or the carried-over one')}
          title="Forget the world picked for this project: its own world when it has one built, else the default or the most recently built world"
        >
          Back to carry-over
        </Button>
      </div>
      <div className={SECTION}>Every world</div>
      {!worlds ? <p className="hint">Loading…</p> : worlds.length ? null : <p className="hint">No worlds yet.</p>}
      <div className="flex flex-col gap-1.5">
        {(worlds || []).map((l) => {
          const here = l.id === shown.world?.id;
          return (
            <div
              key={l.id}
              className={`world-row flex flex-col gap-1.5 rounded-box border px-2.75 py-2 ${here ? 'border-accent-dim' : 'border-line'} bg-bg`}
            >
              <div className="flex items-center gap-2">
                <span className="min-w-0 flex-1 truncate text-[13.5px] font-semibold">{l.name}</span>
                {l.isDefault ? <Pill>default</Pill> : null}
                {here ? <Pill tone="ok">shown here</Pill> : null}
              </div>
              <span className={ROW_META}>
                {l.built ? `${fmt(l.objects)} objects · ${fmt(l.voxels)} voxels` : 'nothing built'} · made for{' '}
                {projectName(l.homeProject)}
                {l.usedBy.length
                  ? ` · used by ${l.usedBy.map(projectName).join(', ')}`
                  : ' · not used by any project'}{' '}
                · {ago(l.updatedAt)}
              </span>
              <div className="flex flex-wrap gap-1">
                {here && shown.how !== 'carried' ? null : (
                  <>
                    <Button
                      size="tiny"
                      onClick={() => void choose('share', l.id, `This project now builds in "${l.name}" too`)}
                      title="Both projects build in the same world"
                    >
                      Share it
                    </Button>
                    <Button
                      variant="ghost"
                      size="tiny"
                      onClick={() => void choose('copy', l.id, `This project now has its own copy of "${l.name}"`)}
                      title="A new world of this project's own, starting as a copy"
                    >
                      Start from a copy
                    </Button>
                  </>
                )}
                <Button
                  variant="ghost"
                  size="tiny"
                  onClick={() => void setDefault(l.isDefault ? null : l.id)}
                  title="The world projects with nothing built of their own show"
                >
                  {l.isDefault ? 'No default' : 'Make it the default'}
                </Button>
                {l.usedBy.length ? null : (
                  <Button variant="ghost" size="tiny" className="danger" onClick={() => void remove(l)}>
                    Delete
                  </Button>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

/** The world picker on its own (from the project menu): works whatever the Station's look. */
function PickerWindow(): ReactNode {
  const { shown, reload } = useWorld();
  return shown ? <WorldPicker shown={shown} reload={reload} /> : <p className="hint">Loading…</p>;
}

export function openWorldPicker(): void {
  const body = document.createElement('div');
  body.className = 'min-w-[min(520px,85vw)]';
  const view = mountReact(body, <PickerWindow />);
  modal({
    title: `${state.data?.project?.name || 'This project'}: its voxel world`,
    body,
    onClose: () => view.unmount(),
  });
}
