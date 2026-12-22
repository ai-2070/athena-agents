// Artifacts: what the teams finished that isn't an outgoing post (a written result, a file, a folder),
// with a preview of each (images, video, audio, 3D models) and a search for when there are many.
import { Plate } from '../ui/surface.tsx';
import { Button, ButtonLink } from '../ui/button.tsx';
import { Pill } from '../ui/marks.tsx';
import { useCallback, useEffect, useRef, useState } from 'react';
import { attempt, md, copy, confirmBox } from '../core.ts';
import { filePreviews } from '../filepreview.tsx';
import { fileUrl } from '../client/connection.ts';
import { rpc } from '../client/rpc.ts';
import { DomNode, Icon, reactPage, useServerEvents } from '../ui/react.tsx';
import { SearchBox } from '../ui/controls.tsx';
import { EmptyState } from '../emptystate.tsx';
import type { Artifact } from '../../shared/types.ts';

const when = (ts?: number) =>
  ts
    ? new Date(ts).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })
    : '';

/** Everything you can search an artifact by, in lower case. */
const haystack = (a: Artifact): string =>
  [a.title, a.note, a.agentName, a.teamName, a.kind, a.path, (a.text || '').slice(0, 20_000)]
    .filter(Boolean)
    .join('\n')
    .toLowerCase();

/** The artifacts that match every word typed (any order, any case). */
export function matching(list: readonly Artifact[], query: string): Artifact[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  return words.length
    ? list.filter((a) => {
        const hay = haystack(a);
        return words.every((w) => hay.includes(w));
      })
    : [...list];
}

// kept while you move around the app, as before
let lastQuery = '';

function ArtifactsPage() {
  const [all, setAll] = useState<Artifact[] | null>(null);
  const [query, setQuery] = useState(lastQuery);
  // (only the latest request's answer counts: an older one, from before another project opened, comes too late)
  const latest = useRef(0);
  const reload = useCallback(() => {
    const ask = ++latest.current;
    return rpc.artifacts.list().then((list) => {
      if (ask === latest.current) setAll(list);
    });
  }, []);
  useEffect(() => void reload().catch(() => setAll([])), [reload]);
  useServerEvents((ev) => (ev.type === 'artifacts' || ev.type === 'project') && void reload());

  const list = matching(all || [], query);
  const total = all?.length || 0;
  const remove = async (a: Artifact) => {
    if (
      !(await confirmBox(`Remove "${a.title}" from the list? The file or folder itself stays where it is.`, {
        ok: 'Remove',
        danger: true,
      }))
    )
      return;
    await attempt(() => rpc.artifacts.remove({ id: a.id }));
    await reload();
  };
  return (
    <>
      {/* (nothing to search until something is there) */}
      {all === null || total ? (
        <div className="art-search mb-6 flex flex-wrap items-center gap-3">
          <SearchBox
            className="w-[min(480px,100%)]"
            placeholder="Search by name, note, team, who made it, file name…"
            label="Search artifacts"
            value={query}
            onChange={(v) => setQuery((lastQuery = v))}
          />
          <span className="hint ml-auto tabular-nums">
            {query.trim() ? `${list.length} of ${total}` : total ? `${total}` : ''}
          </span>
        </div>
      ) : null}
      <div className="flex flex-col gap-4">
        {all === null ? null : list.length ? (
          list.map((a) => <ArtifactCard key={a.id} a={a} onRemove={() => void remove(a)} />)
        ) : total ? (
          <EmptyState icon="search" title={`Nothing matches "${query.trim()}".`} />
        ) : (
          <EmptyState icon="archive" title="Nothing yet.">
            When a team finishes a result that is not a post or email, an agent saves it here with save_artifact.
          </EmptyState>
        )}
      </div>
    </>
  );
}

function ArtifactCard({ a, onRemove }: { a: Artifact; onRemove: () => void }) {
  const kindIcon = a.kind === 'folder' ? 'folder' : a.kind === 'file' ? 'file' : 'file-text';
  const who = [a.agentName ? `by ${a.agentName}` : '', a.teamName ? `team ${a.teamName}` : '']
    .filter(Boolean)
    .join(' · ');
  return (
    <Plate className="panel">
      <div className="flex flex-wrap items-center gap-3">
        <Icon name={kindIcon} className="text-faint" />
        <b>{a.title}</b>
        <Pill>{a.kind}</Pill>
        <span className="flex-1 min-w-0" />
        <span className="hint" title={when(a.createdAt)}>{`done ${when(a.createdAt)}`}</span>
      </div>
      {who ? <div className="hint mt-4">{who}</div> : null}
      {a.note ? <p className="hint mt-4 max-w-[68ch]">{a.note}</p> : null}
      {a.path ? <div className="hint mt-4 font-mono break-all">{a.path}</div> : null}
      {/* the same preview the chats show: image, video, audio, a 3D model you can turn, or a card for other files and folders */}
      {a.path ? <DomNode className="mt-4" make={() => filePreviews([a.path!])} deps={[a.path]} /> : null}
      {a.kind === 'text' && a.text ? (
        <details className="mt-4">
          <summary>Show the result</summary>
          <DomNode make={() => md(a.text!)} deps={[a.text]} />
        </details>
      ) : null}
      <div className="mt-5 flex flex-wrap items-center gap-3">
        {a.kind === 'file' && a.path ? (
          <ButtonLink variant="ghost" size="small" href={fileUrl(a.path)} target="_blank" rel="noopener">
            Open
          </ButtonLink>
        ) : null}
        {a.path ? (
          <Button variant="ghost" size="small" onClick={() => copy(a.path!)}>
            Copy path
          </Button>
        ) : null}
        {a.text ? (
          <Button variant="ghost" size="small" onClick={() => copy(a.text!)}>
            Copy text
          </Button>
        ) : null}
        <span className="flex-1 min-w-0" />
        <Button variant="danger" size="small" onClick={onRemove}>
          Remove
        </Button>
      </div>
    </Plate>
  );
}

export const title = () => 'Artifacts';
export const { render, unmount } = reactPage(() => <ArtifactsPage />);
