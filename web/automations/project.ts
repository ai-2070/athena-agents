// What an automation's steps can name in the open project: its agents, teams and routines, kept current.
import { useCallback, useEffect, useMemo, useState } from 'react';
import { rpc } from '../client/rpc.ts';
import { usePeople } from '../taskboard.tsx';
import { useAppState, useReconnect, useServerEvents } from '../ui/react.tsx';
import type { Names } from '../../shared/automations/describe.ts';
import type { AutomationContext } from '../../shared/automations/validate.ts';
import type { BoardPeople, RoutineListing } from '../../shared/types.ts';

export interface AutomationProject {
  projectId: string;
  people: BoardPeople;
  routines: { id: string; name: string }[];
  names: Names;
  /** For validateGraph. */
  context: AutomationContext;
}

/** null until all of it is loaded, so nothing reads as missing meanwhile. */
export function useAutomationProject(): AutomationProject | null {
  const projectId = useAppState()?.project?.id || '';
  const people = usePeople(projectId);
  const [routines, setRoutines] = useState<RoutineListing[] | null>(null);
  const load = useCallback(
    () =>
      void rpc.routines.list().then(setRoutines, () => {
        setRoutines((was) => was || []);
      }),
    [],
  );
  useEffect(load, [load]);
  useServerEvents((ev) => ev.type === 'routines' && load());
  useReconnect(load);
  return useMemo(() => {
    if (!people || !routines) return null;
    const names = new Map<string, string>([
      ...people.agents.map((a): [string, string] => [`agent:${a.id}`, a.name]),
      ...people.teams.map((t): [string, string] => [`team:${t.id}`, t.name]),
      ...routines.map((r): [string, string] => [`routine:${r.id}`, r.name]),
    ]);
    const ids = (list: { id: string }[]) => new Set(list.map((x) => x.id));
    return {
      projectId,
      people,
      routines,
      names,
      context: { agents: ids(people.agents), teams: ids(people.teams), routines: ids(routines) },
    };
  }, [projectId, people, routines]);
}
