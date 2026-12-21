// Where you were on each project's floor of the Station: the camera and what was picked. Switching projects (or
// leaving the Station) keeps it, and coming back puts it back, so a switch never moves the view or closes the panel.
import type * as THREE from 'three';
import type { MapPick } from './stationdata.ts';

/** The Station's camera, as far as a floor's view needs it. */
export interface FloorCam {
  target: THREE.Vector3;
  az: number;
  el: number;
  zoom: number;
  view: number;
  goal: { target: THREE.Vector3; zoom: number } | null;
}
export interface FloorView {
  target: THREE.Vector3;
  az: number;
  el: number;
  zoom: number;
  view: number;
  pick: MapPick | null;
}
/** What is on the floor now, to tell whether a remembered pick is still there. */
export interface FloorContents {
  agents: (id: string) => boolean;
  teams: (id: string) => boolean;
}

export function floorViews(): {
  keep: (project: string | null, cam: FloorCam, pick: MapPick | null) => void;
  recall: (project: string | null) => FloorView | null;
} {
  const views = new Map<string, FloorView>();
  return {
    keep(project, cam, pick) {
      if (!project) return;
      // (a glide under way counts as arrived)
      views.set(project, {
        target: (cam.goal?.target || cam.target).clone(),
        az: cam.az,
        el: cam.el,
        zoom: cam.goal?.zoom ?? cam.zoom,
        view: cam.view,
        pick,
      });
    },
    recall: (project) => (project && views.get(project)) || null,
  };
}

/** A remembered pick, if it can be shown again: its agent or team is still on the floor. Integrations and the
 *  voxel world come and go with settings, so they are left closed. */
export function pickStillThere(p: MapPick | null, on: FloorContents): MapPick | null {
  if (!p) return null;
  if (p.type === 'agent') return on.agents(p.id) ? p : null;
  if (p.type === 'branch') return on.teams(p.id) ? p : null;
  return p.type === 'brain' || p.type === 'bench' ? p : null;
}
