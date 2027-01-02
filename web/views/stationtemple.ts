// The classic map's architecture: the Brain's rotunda (cut open towards you, like a drawing of the Pantheon), the
// steps and columns around every team and the Bench, and the inlaid floor under it all. station.ts places it and
// says when it moves; the voxel look hides it (userData.temple).
//
// Columns between you and the desks sink to stumps and the ones behind stand tall, so turning the map never hides
// anyone. All columns on the map are a few instanced meshes: one draw per kind of part, however many teams there are.
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { mix, pal } from './stationpalette.ts';

// ---------- where columns stand (pure, tested) ----------
/** A column on its platform, and the way out from there (a unit vector). */
export interface ColumnSpot {
  x: number;
  z: number;
  nx: number;
  nz: number;
}

/** Columns around a round platform: an even number, about `gap` apart, the first at angle `from`. */
export function ringColumns(radius: number, gap = 2.3, from = 0): ColumnSpot[] {
  const n = Math.max(8, Math.round((Math.PI * radius) / gap) * 2);
  return Array.from({ length: n }, (_, k) => {
    const a = from + (k / n) * Math.PI * 2;
    const [nx, nz] = [Math.cos(a), Math.sin(a)];
    return { x: nx * radius, z: nz * radius, nx, nz };
  });
}

/** Columns around a rectangle (w along x, d along z), in order, one on each corner, turned by `turn` (rotation.y). */
export function rectColumns(w: number, d: number, gap = 2.3, turn = 0): ColumnSpot[] {
  const out: ColumnSpot[] = [];
  const [c, s] = [Math.cos(turn), Math.sin(turn)];
  const add = (x: number, z: number, nx: number, nz: number): void => {
    out.push({ x: x * c + z * s, z: -x * s + z * c, nx: nx * c + nz * s, nz: -nx * s + nz * c });
  };
  const r = Math.SQRT1_2;
  const across = Math.max(1, Math.round(w / gap));
  const deep = Math.max(1, Math.round(d / gap));
  for (let k = 0; k < across; k++) add(-w / 2 + (k / across) * w, -d / 2, k ? 0 : -r, k ? -1 : -r);
  for (let k = 0; k < deep; k++) add(w / 2, -d / 2 + (k / deep) * d, k ? 1 : r, k ? 0 : -r);
  for (let k = 0; k < across; k++) add(w / 2 - (k / across) * w, d / 2, k ? 0 : r, k ? 1 : r);
  for (let k = 0; k < deep; k++) add(-w / 2, d / 2 - (k / deep) * d, k ? -1 : -r, k ? 0 : r);
  return out;
}

/** How far towards you a column may face and still stand (0 is side on), and the slack before it changes its mind. */
const CUT = 0.06;
const SLACK = 0.05;
/** Does a column that faces (nx, nz) stand tall, seen from the camera's turn `az`? `was`: what it does now. */
export function standsTall(nx: number, nz: number, az: number, was: boolean): boolean {
  const towards = nx * Math.sin(az) + nz * Math.cos(az);
  return towards < CUT + (was ? SLACK : 0);
}

/** A sunk column's height, as a share of a standing one. */
export const STUMP = 0.17;
const SPEED = 7.5;
/** A column's height (a share of full) one step of `dt` seconds later, easing towards standing or sunk. */
export function easeColumn(now: number, goal: number, dt: number): number {
  const next = now + (goal - now) * (1 - Math.exp(-dt * SPEED));
  return Math.abs(goal - next) < 0.003 ? goal : next;
}

/** How much of its capital a column of this height carries: none once it has sunk, so a clean drum is left. */
export const capitalShare = (height: number): number => {
  const t = Math.min(1, Math.max(0, (height - STUMP) / 0.4));
  return t * t * (3 - 2 * t);
};

/** When each of `n` columns starts to rise on the first view, in ms: round the ring from both sides at once. */
export const riseDelay = (k: number, n: number): number => Math.min(k, n - k) * (460 / Math.max(1, n / 2));

// ---------- sizes, in map units ----------
/** How far a team's steps reach past its platform's radius, and the height of what stands on them. */
export const KREPIS = 2;
const TEAM_RING = 1.08;
const STYLOBATE = 0.5;
const TEAM_COLUMN = 3.5;
/** The rotunda around the Brain. */
export const ROTUNDA = { radius: 5.9, top: 10 };
const R_FLOOR = 0.8;
const R_RING = 4.5;
const R_COLUMN = 4;
const R_ARCH = R_FLOOR + R_COLUMN;
const R_SPRING = R_ARCH + 0.7;
const DOME_IN = 4.25;
const DOME_OUT = 4.68;
const DOME_RISE = 0.84;
const OCULUS = (72 * Math.PI) / 180;
// The cut leans back from the springing of the dome to the far lip of its eye, so you look into the whole vault.
const LEAN = Math.atan(1 / (Math.tan(OCULUS) * DOME_RISE));
/** How tall the dome is along the leaning cut (it is an ellipse there too). */
const CUT_RISE = 1 / Math.hypot(Math.sin(LEAN), Math.cos(LEAN) / DOME_RISE);

// ---------- building blocks ----------
type Paint = THREE.ColorRepresentation;
const tone = new THREE.Color();

/** A shape in one colour, flat shaded and stripped to what the merged ones share. */
function painted(geo: THREE.BufferGeometry, color: Paint): THREE.BufferGeometry {
  const flat = geo.index ? geo.toNonIndexed() : geo;
  if (flat !== geo) geo.dispose();
  flat.deleteAttribute('uv');
  flat.computeVertexNormals();
  tone.set(color);
  const n = flat.attributes.position.count;
  const rgb = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) rgb.set([tone.r, tone.g, tone.b], i * 3);
  flat.setAttribute('color', new THREE.BufferAttribute(rgb, 3));
  return flat;
}
function merged(parts: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const geo = mergeGeometries(parts);
  for (const p of parts) p.dispose();
  return geo;
}
const box = (w: number, h: number, d: number, x: number, y: number, z: number, c: Paint): THREE.BufferGeometry =>
  painted(new THREE.BoxGeometry(w, h, d).translate(x, y, z), c);
const lathe = (points: [number, number][], segments: number, c: Paint): THREE.BufferGeometry =>
  painted(
    new THREE.LatheGeometry(
      points.map(([x, y]) => new THREE.Vector2(x, y)),
      segments,
    ),
    c,
  );

/** A fluted shaft, one unit tall, with a flat top. It gets thinner upwards in the shader (shaftStone), by its real
 *  height: a sunk column is then the foot of a tall one, cut off, and not a small copy of it. */
function shaftGeometry(flutes: number): THREE.BufferGeometry {
  const around = flutes * 2;
  const rows = 4;
  const pos: number[] = [];
  const at = (k: number, row: number): [number, number, number] => {
    const y = row / rows;
    const r = 0.28 * (k % 2 ? 0.86 : 1);
    const a = (k / around) * Math.PI * 2;
    return [Math.cos(a) * r, y, Math.sin(a) * r];
  };
  for (let k = 0; k < around; k++)
    for (let row = 0; row < rows; row++) {
      const [a, b, c, d] = [at(k, row), at(k, row + 1), at(k + 1, row + 1), at(k + 1, row)];
      pos.push(...a, ...b, ...c, ...a, ...c, ...d);
    }
  for (let k = 0; k < around; k++) pos.push(0, 1, 0, ...at(k + 1, rows), ...at(k, rows));
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  return painted(geo, pal.marble);
}

function shaftStone(): THREE.MeshStandardMaterial {
  const m = stone();
  m.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader.replace(
      '#include <begin_vertex>',
      `#include <begin_vertex>
#ifdef USE_INSTANCING
  transformed.xz *= 1.0 - 0.16 * pow(clamp(position.y * instanceMatrix[1].y / 3.1, 0.0, 1.0), 1.7);
#endif`,
    );
  };
  m.customProgramCacheKey = () => 'temple-shaft';
  return m;
}

/** The foot of a column: a square plinth and two rolls. */
const BASE_H = 0.28;
const baseGeometry = (): THREE.BufferGeometry =>
  merged([
    box(0.82, 0.1, 0.82, 0, 0.05, 0, pal.marbleLow),
    lathe(
      [
        [0.38, 0.1],
        [0.41, 0.145],
        [0.37, 0.19],
        [0.31, 0.21],
        [0.345, 0.245],
        [0.29, BASE_H],
      ],
      14,
      pal.marble,
    ),
  ]);

/** An Ionic capital: two scrolls with gilded eyes under a thin slab. Its front faces along z. */
const IONIC_H = 0.34;
function ionicGeometry(): THREE.BufferGeometry {
  const parts = [
    lathe(
      [
        [0.235, 0],
        [0.26, 0.03],
        [0.25, 0.06],
        [0.35, 0.14],
      ],
      14,
      pal.capital,
    ),
    box(0.62, 0.1, 0.5, 0, 0.2, 0, pal.capital),
    box(0.7, 0.03, 0.62, 0, IONIC_H - 0.065, 0, pal.abacus),
    box(0.74, 0.05, 0.66, 0, IONIC_H - 0.025, 0, pal.marble),
  ];
  for (const side of [-1, 1]) {
    parts.push(
      painted(
        new THREE.CylinderGeometry(0.14, 0.14, 0.58, 14).rotateX(Math.PI / 2).translate(side * 0.31, 0.15, 0),
        pal.capital,
      ),
      painted(
        new THREE.CylinderGeometry(0.055, 0.055, 0.63, 8).rotateX(Math.PI / 2).translate(side * 0.31, 0.15, 0),
        pal.gold,
      ),
    );
  }
  return merged(parts);
}

/** A Corinthian capital for the rotunda: two rows of leaves curling out of a bell. */
const CORINTH_H = 0.5;
function corinthGeometry(): THREE.BufferGeometry {
  const parts = [
    lathe(
      [
        [0.235, 0],
        [0.24, 0.16],
        [0.27, 0.32],
        [0.34, 0.42],
      ],
      14,
      pal.capital,
    ),
    box(0.74, 0.03, 0.74, 0, CORINTH_H - 0.065, 0, pal.abacus),
    box(0.78, 0.05, 0.78, 0, CORINTH_H - 0.025, 0, pal.marble),
  ];
  const leaf = (angle: number, y: number, tall: number): THREE.BufferGeometry => {
    const g = new THREE.PlaneGeometry(0.17, tall, 2, 3);
    const p = g.attributes.position;
    for (let i = 0; i < p.count; i++) {
      const up = p.getY(i) / tall + 0.5;
      const edge = Math.abs(p.getX(i)) / 0.085;
      p.setXYZ(
        i,
        p.getX(i) * (1 - 0.35 * up),
        y + up * tall * (up > 0.9 ? 0.86 : 1),
        0.25 + up ** 3 * 0.15 - edge * 0.02,
      );
    }
    return painted(g.rotateY(angle), pal.gold);
  };
  for (let k = 0; k < 8; k++) {
    parts.push(leaf((k / 8) * Math.PI * 2, 0.01, 0.22), leaf(((k + 0.5) / 8) * Math.PI * 2, 0.13, 0.26));
  }
  for (const [x, z] of [
    [-1, -1],
    [1, -1],
    [1, 1],
    [-1, 1],
  ])
    parts.push(painted(new THREE.SphereGeometry(0.07, 8, 6).translate(x * 0.31, 0.38, z * 0.31), pal.gold));
  return merged(parts);
}

/** What lies across two columns: beam, painted band, triglyphs and cornice. One unit long; its front faces z. */
const LINTEL_H = 0.6;
function lintelGeometry(): THREE.BufferGeometry {
  const parts = [
    box(1, 0.2, 0.44, 0, 0.1, 0, pal.marble),
    box(1, 0.045, 0.5, 0, 0.2225, 0, pal.taenia),
    box(1, 0.235, 0.42, 0, 0.3625, 0, pal.metope),
    box(1, 0.12, 0.66, 0, 0.54, 0, pal.marble),
  ];
  // one over each column (half of it on this block, half on the next) and one between
  for (const [x, w] of [
    [-0.47, 0.06],
    [0, 0.12],
    [0.47, 0.06],
  ])
    parts.push(box(w, 0.235, 0.47, x, 0.3625, 0, pal.glyph));
  return merged(parts);
}

// ---------- the meander ----------
let meander: THREE.CanvasTexture | null = null;
/** One turn of the key, white on nothing: the material colours it. Shared, so never thrown away with a map. */
function meanderTexture(): THREE.CanvasTexture {
  if (meander) return meander;
  const u = 16;
  const c = document.createElement('canvas');
  c.width = u * 6;
  c.height = u * 6;
  const ctx = c.getContext('2d');
  if (ctx) {
    ctx.fillStyle = '#fff';
    // the running line, then the hook that stands on it
    for (const [x, y, w, h] of [
      [0, 5, 6, 1],
      [0, 0, 1, 6],
      [0, 0, 5, 1],
      [4, 0, 1, 4],
      [2, 3, 3, 1],
      [2, 2, 1, 2],
    ])
      ctx.fillRect(x * u, y * u, w * u, h * u);
  }
  meander = new THREE.CanvasTexture(c);
  meander.wrapS = THREE.RepeatWrapping;
  meander.colorSpace = THREE.SRGBColorSpace;
  meander.anisotropy = 8;
  meander.userData.shared = true;
  return meander;
}

/** A flat ring with the key running round it. */
function meanderRing(inner: number, outer: number, color: Paint, opacity: number): THREE.Mesh {
  const turns = Math.round((Math.PI * (inner + outer)) / (outer - inner));
  const segments = Math.max(64, turns * 2);
  const geo = new THREE.PlaneGeometry(1, 1, segments, 1);
  const p = geo.attributes.position;
  const uv = geo.attributes.uv;
  for (let i = 0; i < p.count; i++) {
    const t = uv.getX(i);
    const r = uv.getY(i) > 0.5 ? outer : inner;
    p.setXYZ(i, Math.cos(t * Math.PI * 2) * r, 0, Math.sin(t * Math.PI * 2) * r);
    uv.setX(i, t * turns);
  }
  geo.computeVertexNormals();
  const mesh = new THREE.Mesh(
    geo,
    new THREE.MeshStandardMaterial({
      map: meanderTexture(),
      color,
      transparent: true,
      opacity,
      roughness: 0.7,
      depthWrite: false,
      side: THREE.DoubleSide,
      ...(pal.dark ? { emissive: new THREE.Color(color), emissiveIntensity: 0.35 } : {}),
    }),
  );
  if (pal.dark) (mesh.material as THREE.MeshStandardMaterial).emissiveMap = meanderTexture();
  mesh.receiveShadow = true;
  return mesh;
}

// ---------- steps ----------
/** Steps around something round: a flat top from `inner` to `outer`, then down to the ground. */
function roundSteps(inner: number, outer: number, top: number, steps: number): THREE.BufferGeometry {
  const tread = 0.32;
  const drop = top / steps;
  const points: [number, number][] = [];
  for (let k = steps - 1; k >= 0; k--) {
    const r = outer + k * tread;
    const y = top - k * drop;
    points.push([r, y - drop], [r, y]);
  }
  points.push([inner, top]);
  return lathe(points, 72, pal.step);
}
/** A thin line along every step's edge, so the steps read from far away. */
function stepEdges(outer: number, top: number, steps: number): THREE.BufferGeometry {
  const pos: number[] = [];
  const n = 96;
  for (let s = 0; s < steps; s++) {
    const r = outer + s * 0.32;
    const y = top - (s * top) / steps + 0.004;
    for (let k = 0; k < n; k++)
      for (const a of [k, k + 1]) {
        const t = (a / n) * Math.PI * 2;
        pos.push(Math.cos(t) * r, y, Math.sin(t) * r);
      }
  }
  return new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
}
const stone = (): THREE.MeshStandardMaterial => new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.82 });
const edgeLine = (): THREE.LineBasicMaterial =>
  new THREE.LineBasicMaterial({ color: pal.stepEdge, transparent: true, opacity: pal.dark ? 0.55 : 0.8 });

/** The steps and the meander around a team's round platform (radius as in shared/stationlayout.ts). */
export function teamKrepis(radius: number, color: Paint): THREE.Object3D[] {
  const steps = new THREE.Mesh(roundSteps(radius - 0.2, radius + KREPIS - 0.64, STYLOBATE, 3), stone());
  steps.castShadow = steps.receiveShadow = true;
  const edges = new THREE.LineSegments(stepEdges(radius + KREPIS - 0.64, STYLOBATE, 3), edgeLine());
  const key = meanderRing(radius - 0.38, radius + 0.6, color, pal.dark ? 0.9 : 0.95);
  key.position.y = STYLOBATE + 0.022;
  return [steps, edges, key];
}
/** A lower step around the Bench's slab. */
export function benchKrepis(w: number, d: number): THREE.Object3D[] {
  const geo = merged([
    box(w + 2.2, 0.4, d + 2.2, 0, 0.199, 0, pal.step),
    box(w + 2.9, 0.27, d + 2.9, 0, 0.135, 0, pal.step),
    box(w + 3.6, 0.135, d + 3.6, 0, 0.0675, 0, pal.step),
  ]);
  const steps = new THREE.Mesh(geo, stone());
  steps.castShadow = steps.receiveShadow = true;
  const edges = new THREE.LineSegments(new THREE.EdgesGeometry(geo), edgeLine());
  return [steps, edges];
}
export const teamColumns = (radius: number): ColumnSpot[] => ringColumns(radius + TEAM_RING);
export const benchColumns = (w: number, d: number, turn: number): ColumnSpot[] =>
  rectColumns(w + 1.5, d + 1.5, 2.5, turn);

// ---------- the rotunda ----------
const domeAt = (r: number, up: number, around: number): [number, number, number] => [
  Math.cos(up) * r * Math.cos(around),
  R_SPRING + Math.sin(up) * r * DOME_RISE,
  Math.cos(up) * r * Math.sin(around),
];
const COFFERS = 28;
/** The heights (angles) between the five rings of coffers: each about as tall as it is wide, so they shrink upwards. */
const COFFER_RINGS = ((): number[] => {
  const out = [0.07];
  for (let k = 0; k < 5; k++) out.push(out[k] + ((0.92 * Math.PI * 2) / COFFERS) * Math.cos(out[k]));
  return out;
})();

/** The dome's inside: five rings of 28 stepped coffers with a gilded rosette each, as in the Pantheon. */
function coffers(): THREE.BufferGeometry {
  const byColor = new Map<string, number[]>();
  const quad = (c: string, a: number[], b: number[], d: number[], e: number[]): void => {
    const to = byColor.get(c) || [];
    byColor.set(c, to);
    to.push(...a, ...b, ...d, ...a, ...d, ...e);
  };
  // a frame between two rectangles of the dome, each at its own depth
  type Cell = [up0: number, up1: number, at0: number, at1: number, r: number];
  const inset = ([u0, u1, a0, a1]: Cell, by: number, r: number): Cell => [
    u0 + (u1 - u0) * by,
    u1 - (u1 - u0) * by,
    a0 + (a1 - a0) * by,
    a1 - (a1 - a0) * by,
    r,
  ];
  const corners = ([u0, u1, a0, a1, r]: Cell): number[][] => [
    domeAt(r, u0, a0),
    domeAt(r, u0, a1),
    domeAt(r, u1, a1),
    domeAt(r, u1, a0),
  ];
  const frame = (c: string, outer: Cell, inner: Cell): void => {
    const [o, i] = [corners(outer), corners(inner)];
    for (let k = 0; k < 4; k++) quad(c, o[k], o[(k + 1) % 4], i[(k + 1) % 4], i[k]);
  };
  const step = (Math.PI * 2) / COFFERS;
  for (let ring = 0; ring < 5; ring++)
    for (let k = 0; k < COFFERS; k++) {
      const cell: Cell = [COFFER_RINGS[ring], COFFER_RINGS[ring + 1], k * step, (k + 1) * step, DOME_IN];
      const lip = inset(cell, 0.13, DOME_IN);
      const shelf = inset(cell, 0.15, DOME_IN + 0.12);
      const shelf2 = inset(cell, 0.27, DOME_IN + 0.12);
      const panel = inset(cell, 0.29, DOME_IN + 0.24);
      frame(pal.vault, cell, lip);
      frame(pal.cofferEdge, lip, shelf);
      frame(pal.vault, shelf, shelf2);
      frame(pal.cofferEdge, shelf2, panel);
      const p = corners(panel);
      quad(pal.coffer, p[0], p[1], p[2], p[3]);
      const r = corners(inset(cell, 0.44, DOME_IN + 0.19));
      quad(pal.gold, r[0], r[1], r[2], r[3]);
    }
  // the plain bands under and over the coffers, up to the eye
  const [low, high] = [COFFER_RINGS[0], COFFER_RINGS[5]];
  for (let k = 0; k < 56; k++) {
    const [a0, a1] = [(k / 56) * Math.PI * 2, ((k + 1) / 56) * Math.PI * 2];
    for (const [u0, u1] of [
      [0, low],
      [high, (high + OCULUS) / 2],
      [(high + OCULUS) / 2, OCULUS],
    ]) {
      const c = corners([u0, u1, a0, a1, DOME_IN]);
      quad(pal.vault, c[0], c[1], c[2], c[3]);
    }
  }
  return merged(
    [...byColor].map(([c, pos]) =>
      painted(new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)), c),
    ),
  );
}

/** The outside of the dome: stepped rings at its foot, then smooth up to the eye. */
function shell(): THREE.BufferGeometry {
  const points: [number, number][] = [];
  const at = (up: number): [number, number] => [
    Math.cos(up) * DOME_OUT,
    R_SPRING + Math.sin(up) * DOME_OUT * DOME_RISE,
  ];
  for (let k = 0; k < 5; k++) {
    const [r, y] = at(0.02 + k * 0.1);
    points.push([r, y], [r, at(0.02 + (k + 1) * 0.1)[1]]);
  }
  for (let k = 0; k <= 8; k++) points.push(at(0.52 + (k / 8) * (OCULUS - 0.52)));
  const inner = domeAt(DOME_IN, OCULUS, 0);
  points.push([inner[0], inner[1]]);
  return lathe(points, 56, pal.marble);
}

/** The ring that lies on the rotunda's columns. */
function ringBeam(): THREE.BufferGeometry {
  const y = R_ARCH;
  const band = (r0: number, r1: number, y0: number, y1: number, c: Paint): THREE.BufferGeometry =>
    lathe(
      [
        [r0, y0],
        [r1, y0],
        [r1, y1],
        [r0, y1],
        [r0, y0],
      ],
      64,
      c,
    );
  const parts = [
    band(4.26, 4.74, y, y + 0.24, pal.marble),
    band(4.22, 4.79, y + 0.24, y + 0.29, pal.taenia),
    band(4.28, 4.72, y + 0.29, y + 0.57, pal.metope),
    band(4.14, 4.96, y + 0.57, y + 0.7, pal.marble),
  ];
  for (let k = 0; k < 48; k++) {
    const a = (k / 48) * Math.PI * 2;
    parts.push(painted(new THREE.BoxGeometry(0.5, 0.28, 0.24).translate(R_RING, y + 0.43, 0).rotateY(-a), pal.glyph));
  }
  return merged(parts);
}

/** The wall behind the columns, by day: marble in the shade, darkest at its foot, for the sun to be bright against. */
function drumWall(): THREE.BufferGeometry {
  const rows = 6;
  const geo = lathe(
    Array.from({ length: rows + 1 }, (_, k): [number, number] => [4.67, R_FLOOR + (k / rows) * (R_COLUMN - 0.03)]),
    56,
    pal.wall,
  );
  const at = geo.attributes.position;
  const rgb = geo.attributes.color;
  for (let i = 0; i < at.count; i++) {
    const k = 0.72 + 0.28 * ((at.getY(i) - R_FLOOR) / R_COLUMN);
    rgb.setXYZ(i, rgb.getX(i) * k, rgb.getY(i) * k, rgb.getZ(i) * k);
  }
  return geo;
}

/** The cut itself: the ring and the dome's thickness, filled in as architects draw it. Measured from the springing. */
function sectionShape(): THREE.Shape {
  const at = (r: number, turn: number): [number, number] => [Math.cos(turn) * r, Math.sin(turn) * r * CUT_RISE];
  // where a height on the dome comes on the leaning cut
  const along = (up: number): number => Math.asin(Math.min(1, Math.sin(up) / Math.sin(OCULUS)));
  const y = R_ARCH - R_SPRING;
  const half: [number, number][] = [
    [4.26, y],
    [4.74, y],
    [4.74, y + 0.24],
    [4.79, y + 0.24],
    [4.79, y + 0.29],
    [4.72, y + 0.29],
    [4.72, y + 0.57],
    [4.96, y + 0.57],
    [4.96, 0],
  ];
  const outer: [number, number][] = [];
  for (let k = 0; k <= 48; k++) outer.push(at(DOME_OUT, (k / 48) * Math.PI));
  // the inside, from the foot up, with each coffer's hollow
  const inner: [number, number][] = [
    [4.22, y + 0.24],
    [4.22, y + 0.29],
    [4.28, y + 0.29],
    [4.28, y + 0.57],
    [4.14, y + 0.57],
    [4.14, 0],
    at(DOME_IN, 0),
  ];
  for (let ring = 0; ring < 5; ring++) {
    const [lo, hi] = [COFFER_RINGS[ring], COFFER_RINGS[ring + 1]];
    for (const [t, deep] of [
      [0.13, 0],
      [0.15, 0.12],
      [0.27, 0.12],
      [0.29, 0.24],
      [0.71, 0.24],
      [0.73, 0.12],
      [0.85, 0.12],
      [0.87, 0],
    ])
      inner.push(at(DOME_IN + deep, along(lo + (hi - lo) * t)));
  }
  for (let k = 0; k < 6; k++) {
    const from = along(COFFER_RINGS[5]);
    inner.push(at(DOME_IN, from + (k / 6) * (Math.PI / 2 - from)));
  }
  const mirror = (pts: [number, number][]): [number, number][] =>
    pts.map(([x, h]): [number, number] => [-x, h]).reverse();
  const all = [
    ...half,
    ...outer,
    ...mirror(half),
    ...mirror(inner).reverse(),
    at(DOME_IN, Math.PI / 2),
    ...[...inner].reverse(),
  ];
  return new THREE.Shape(all.map(([x, h]) => new THREE.Vector2(x, h)));
}

// ---------- the sun in the rotunda ----------
/** Where the sun stands by day, as a way to go from the ground: to your right on the map's first view. */
export const SUN_DAY = new THREE.Vector3(0.38, 1, -0.33).normalize();
const SUN_FALLS = Math.atan2(-SUN_DAY.z, -SUN_DAY.x);
const EYE_Y = R_SPRING + Math.sin(OCULUS) * ((DOME_IN + DOME_OUT) / 2) * DOME_RISE;
/** Where the patch of sun lies on the rotunda's floor after so many seconds: it wanders round, as the real one does. */
export function sunSpot(seconds: number): { x: number; z: number } {
  const turn = SUN_FALLS + 0.26 * Math.sin((seconds / 110) * Math.PI * 2);
  const out = 3 + 0.3 * Math.sin((seconds / 170) * Math.PI * 2);
  return { x: Math.cos(turn) * out, z: Math.sin(turn) * out };
}

interface Sunlight {
  parts: THREE.Object3D[];
  move(seconds: number, az: number): void;
}
/** Sunlight falling through the eye of the dome. Light can't be added to white, so the floor under the dome lies in cool
 *  shade and the sun is where that shade isn't: a slanting shaft with dust in it, and a bright patch where it lands. */
function sunlight(): Sunlight {
  const time = { value: 0 };
  const spot = { value: new THREE.Vector2() };
  const towards = { value: new THREE.Vector2(0, 1) };
  const warm = { value: new THREE.Color(pal.sunEdge) };
  const white = { value: new THREE.Color(pal.sunCore) };
  const see = { transparent: true, depthWrite: false };
  const floor = new THREE.Mesh(
    new THREE.CircleGeometry(R_RING + 0.45, 64),
    new THREE.ShaderMaterial({
      ...see,
      uniforms: { spot, towards, warm, white, shade: { value: new THREE.Color(pal.shadeFloor) } },
      vertexShader: `
varying vec2 vAt;
void main() {
  vAt = vec2(position.x, -position.y);
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`,
      fragmentShader: `
uniform vec2 spot;
uniform vec2 towards;
uniform vec3 warm;
uniform vec3 white;
uniform vec3 shade;
varying vec2 vAt;
void main() {
  // deepest at the back, gone where the dome is cut open
  float edge = 1.0 - smoothstep(4.3, 4.95, length(vAt));
  float dark = edge * (0.74 - 0.68 * smoothstep(-1.2, 4.4, dot(vAt, towards)));
  // the patch: a round eye's light lands a little long, away from the sun
  vec2 out1 = normalize(spot);
  vec2 q = vAt - spot;
  float d = length(vec2(dot(q, out1) * 0.93, q.x * out1.y - q.y * out1.x)) / 1.26;
  float lit = 1.0 - smoothstep(0.93, 1.03, d);
  float glow = exp(-max(0.0, d - 0.95) * 3.4) * 0.3 * edge;
  vec3 col = mix(shade, warm, glow / max(0.001, glow + dark * (1.0 - glow)));
  float a = glow + dark * (1.0 - glow);
  col = mix(col, mix(white, warm, smoothstep(0.7, 1.0, d) * 0.5), lit);
  a = mix(a, 0.9, lit);
  gl_FragColor = vec4(col, a);
  #include <colorspace_fragment>
}`,
    }),
  );
  floor.rotation.x = -Math.PI / 2;
  floor.position.y = R_FLOOR + 0.035;
  floor.renderOrder = -4;

  const above = 8;
  const shaft = new THREE.Mesh(
    new THREE.PlaneGeometry(1, 1),
    new THREE.ShaderMaterial({
      ...see,
      side: THREE.DoubleSide,
      uniforms: { time, warm, white, eye: { value: 0.5 } },
      vertexShader: `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`,
      fragmentShader: `
uniform float time;
uniform float eye;
uniform vec3 warm;
uniform vec3 white;
varying vec2 vUv;
// slow streaks along the light, as clouds and dust make them
float streak(float x) {
  return 0.5 + 0.28 * sin(x * 9.0 + time * 0.11) + 0.22 * sin(x * 21.0 - time * 0.17 + 1.7);
}
void main() {
  float x = vUv.x * 2.0 - 1.0;
  float body = 1.0 - smoothstep(0.82, 1.0, abs(x));
  float rim = smoothstep(0.45, 1.0, abs(x));
  float inside = 1.0 - smoothstep(eye - 0.02, eye + 0.03, vUv.y);
  float sky = pow(1.0 - clamp((vUv.y - eye) / (1.0 - eye), 0.0, 1.0), 1.7);
  float foot = smoothstep(0.0, 0.13, vUv.y);
  float a = body * mix(0.5 * sky, 0.66, inside) * foot * (0.72 + 0.4 * streak(x));
  gl_FragColor = vec4(mix(white, warm, mix(0.8, rim * 0.5 + 0.06, inside)), a);
  #include <colorspace_fragment>
}`,
    }),
  );
  // over the globe: it lights what it passes through
  shaft.renderOrder = 2;
  // dust that turns in the light and nowhere else
  const N = 64;
  const seeds = new Float32Array(N * 3);
  for (let i = 0; i < seeds.length; i++) seeds[i] = Math.random();
  const motes = new THREE.Points(
    new THREE.BufferGeometry().setAttribute('position', new THREE.BufferAttribute(seeds, 3)),
    new THREE.ShaderMaterial({
      ...see,
      uniforms: { time, warm },
      vertexShader: `
uniform float time;
varying float vA;
void main() {
  float y = fract(position.y - time * (0.004 + position.z * 0.006));
  float turn = position.x * 6.2832 + time * (0.05 + position.z * 0.08);
  float r = 0.95 * sqrt(position.z);
  vA = smoothstep(0.0, 0.12, y) * (1.0 - smoothstep(0.85, 1.0, y)) * (0.55 + 0.45 * sin(time * 0.7 + position.x * 40.0));
  vec4 at = modelViewMatrix * vec4(cos(turn) * r, y, sin(turn) * r, 1.0);
  gl_Position = projectionMatrix * at;
  // as big as they are far away: the camera has no perspective, so its zoom is the scale
  gl_PointSize = clamp(projectionMatrix[1][1] * 62.0, 1.5, 5.0);
}`,
      fragmentShader: `
uniform vec3 warm;
varying float vA;
void main() {
  float d = length(gl_PointCoord - 0.5);
  gl_FragColor = vec4(mix(vec3(1.0), warm, 0.35), (1.0 - smoothstep(0.2, 0.5, d)) * vA);
  #include <colorspace_fragment>
}`,
    }),
  );
  motes.frustumCulled = false;
  motes.renderOrder = 3;

  const eye = new THREE.Vector3(0, EYE_Y, 0);
  const land = new THREE.Vector3();
  const [x, y, z, view] = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
  const basis = new THREE.Matrix4();
  return {
    parts: [floor, shaft, motes],
    move(seconds, az) {
      time.value = seconds;
      const at = sunSpot(seconds);
      spot.value.set(at.x, at.z);
      towards.value.set(Math.sin(az), Math.cos(az));
      land.set(at.x, R_FLOOR + 0.05, at.z);
      y.subVectors(eye, land);
      const fall = y.length();
      y.divideScalar(fall);
      // the sheet turns about the light's own line to face you
      view.set(Math.sin(az), Math.SQRT1_2, Math.cos(az)).normalize();
      x.crossVectors(y, view).normalize();
      z.crossVectors(x, y);
      basis.makeBasis(x, y, z);
      const long = fall + above;
      shaft.quaternion.setFromRotationMatrix(basis);
      shaft.scale.set(2.7, long, 1);
      shaft.position.copy(land).addScaledVector(y, long / 2);
      (shaft.material as THREE.ShaderMaterial).uniforms.eye.value = fall / long;
      motes.quaternion.copy(shaft.quaternion);
      motes.scale.set(1, fall * 0.96, 1);
      motes.position.copy(land);
    },
  };
}

export interface Rotunda {
  /** what stands on the ground (you can click it) and what is over it (you click through it) */
  group: THREE.Group;
  /** the light through the eye of the dome. Night: how strong the lamp's ray is. Day: the sun after so many seconds. */
  shine(strength: number, seconds: number, az: number): void;
  /** cuts it open towards a camera turned by az */
  turn(az: number): void;
  /** sets the dome on columns this tall (a share of full): it rides up on them the first time */
  lift(share: number): void;
  dispose(): void;
}

export function buildRotunda(): Rotunda {
  const group = new THREE.Group();
  const cut = { value: new THREE.Vector3(0, 0, 1) };
  // nearer to you than the middle: not drawn
  const opened = (m: THREE.MeshStandardMaterial): THREE.MeshStandardMaterial => {
    m.onBeforeCompile = (shader) => {
      shader.uniforms.templeCut = cut;
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nvarying vec3 vTemple;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\nvTemple = position;');
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', '#include <common>\nuniform vec3 templeCut;\nvarying vec3 vTemple;')
        .replace(
          'void main() {',
          // (the wall under the ring is cut straight down, a little behind the columns at either end)
          `void main() {
  float near = vTemple.y < ${(R_ARCH - 0.02).toFixed(4)}
    ? dot(vTemple.xz, normalize(templeCut.xz)) + 0.3
    : dot(vTemple - vec3(0.0, ${R_SPRING.toFixed(4)}, 0.0), templeCut);
  if (near > 0.0) discard;`,
        );
    };
    m.customProgramCacheKey = () => 'temple-cut';
    return m;
  };
  const through = (o: THREE.Object3D): void => void (o.raycast = () => {});

  const floor = new THREE.Mesh(roundSteps(0.01, ROTUNDA.radius - 0.64, R_FLOOR, 3), stone());
  floor.castShadow = floor.receiveShadow = true;
  const edges = new THREE.LineSegments(stepEdges(ROTUNDA.radius - 0.64, R_FLOOR, 3), edgeLine());
  const key = meanderRing(3.2, 3.95, pal.glyph, 0.95);
  key.position.y = R_FLOOR + 0.02;
  key.renderOrder = -5;
  // the globe sits in a low stone bowl (a smaller one by day: the sun needs the floor)
  const wide = pal.dark ? 1 : 0.72;
  const bowl = new THREE.Mesh(
    lathe(
      (
        [
          [2.75, 0],
          [2.75, 0.12],
          [2.5, 0.18],
          [2.55, 0.42],
          [2.38, 0.5],
          [2.2, 0.42],
          [2.1, 0],
        ] as const
      ).map(([r, y]): [number, number] => [r * wide, R_FLOOR + y * wide]),
      48,
      pal.dark ? pal.marble : pal.vault,
    ),
    stone(),
  );
  bowl.receiveShadow = true;

  const over = new THREE.Mesh(
    merged([ringBeam(), coffers(), shell(), ...(pal.dark ? [] : [drumWall()])]),
    opened(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.8, side: THREE.DoubleSide })),
  );
  const section = new THREE.Group();
  const fill = new THREE.MeshBasicMaterial({ color: pal.section, side: THREE.DoubleSide });
  const outline = new THREE.LineBasicMaterial({ color: pal.sectionEdge });
  const shape = sectionShape();
  section.add(
    new THREE.Mesh(new THREE.ShapeGeometry(shape), fill),
    new THREE.LineLoop(new THREE.BufferGeometry().setFromPoints(shape.getPoints()), outline),
  );
  section.position.y = R_SPRING;
  section.rotation.order = 'YXZ';
  section.rotation.x = -LEAN;
  // the bronze ring of the eye, whole
  const eyeR = (DOME_IN + DOME_OUT) / 2;
  const eye = new THREE.Mesh(
    painted(new THREE.TorusGeometry(Math.cos(OCULUS) * eyeR, 0.085, 8, 48).rotateX(Math.PI / 2), pal.gold),
    stone(),
  );
  eye.position.y = R_SPRING + Math.sin(OCULUS) * eyeR * DOME_RISE + 0.04;

  // by night a lamp's ray: a soft sheet of light that always faces you, full where it lands and gone up in the sky
  const rayGeo = new THREE.PlaneGeometry(1, 1, 12, 14);
  const at = rayGeo.attributes.position;
  const fade = new Float32Array(at.count * 4);
  for (let i = 0; i < at.count; i++) {
    const across = at.getX(i) * 2;
    const up = at.getY(i) + 0.5;
    at.setXYZ(i, across * (1.25 + up * 0.35), 1.5 + up * 17, 0);
    fade.set([1, 1, 1, Math.cos((across * Math.PI) / 2) ** 2 * (1 - up) ** 1.5 * Math.min(1, up * 5)], i * 4);
  }
  rayGeo.setAttribute('color', new THREE.BufferAttribute(fade, 4));
  const ray = new THREE.Mesh(
    rayGeo as THREE.BufferGeometry,
    new THREE.MeshBasicMaterial({
      color: pal.ray,
      vertexColors: true,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: pal.blend,
    }),
  );
  const day = pal.dark ? null : sunlight();
  ray.visible = !day;
  for (const o of [over, eye, ray, ...section.children, ...(day?.parts || [])]) through(o);
  const roof = new THREE.Group();
  roof.add(over, section, eye);
  group.add(floor, edges, key, bowl, roof, ray, ...(day?.parts || []));
  return {
    group,
    shine(strength, seconds, az) {
      if (day) day.move(seconds, az);
      else ray.material.opacity = strength;
    },
    turn(az) {
      cut.value.set(Math.sin(az) * Math.cos(LEAN), Math.sin(LEAN), Math.cos(az) * Math.cos(LEAN));
      section.rotation.y = ray.rotation.y = az;
    },
    lift(share) {
      roof.position.y = (share - 1) * R_COLUMN;
    },
    dispose() {
      group.removeFromParent();
      group.traverse((o) => {
        const m = o as THREE.Mesh;
        m.geometry?.dispose();
        (m.material as THREE.Material | undefined)?.dispose();
      });
    },
  };
}

// ---------- the floor ----------
/** The Pantheon's floor: squares that hold a circle and a square by turns. Fine lines at night, pale inlay by day. */
export function templeFloor(): THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial> {
  const mat = new THREE.ShaderMaterial({
    uniforms: {
      line: { value: new THREE.Color() },
      discA: { value: new THREE.Color() },
      discB: { value: new THREE.Color() },
      slab: { value: new THREE.Color() },
      ground: { value: new THREE.Color() },
      strength: { value: new THREE.Vector3() },
      reach: { value: 60 },
      opacity: { value: 1 },
    },
    vertexShader: `
varying vec2 vAt;
void main() {
  vAt = position.xy;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`,
    fragmentShader: `
uniform vec3 line;
uniform vec3 discA;
uniform vec3 discB;
uniform vec3 slab;
uniform vec3 ground;
uniform vec3 strength; // how strong the lines, the inlay and the slabs are
uniform float reach;
uniform float opacity;
varying vec2 vAt;
float inside(float d, float px) { return 1.0 - smoothstep(-px, px, d); }
float stroke(float d, float px) { return 1.0 - smoothstep(px * 0.35, px * 1.25, abs(d)); }
void main() {
  vec2 p = vAt / 7.0;
  vec2 id = floor(p);
  vec2 q = fract(p) - 0.5;
  float px = max(length(vec2(dFdx(p.x), dFdy(p.x))), length(vec2(dFdx(p.y), dFdy(p.y)))) * 0.75;
  float turn = mod(id.x + id.y, 2.0);
  float square = max(abs(q.x), abs(q.y));
  float shape = turn > 0.5 ? length(q) - 0.31 : square - 0.25;
  float frame = square - 0.44;
  float lines = max(stroke(shape, px), stroke(frame, px));
  // far away the lines would flicker into a grey haze: they fade first
  lines *= 1.0 - smoothstep(0.05, 0.16, px);
  float disc = inside(shape, px);
  vec3 stoneIn = turn > 0.5 ? (mod(id.x, 4.0) < 2.0 ? discA : discB) : mix(ground, slab, 0.6);
  float tile = inside(frame, px);
  vec3 col = mix(ground, slab, tile * strength.z);
  float a = tile * strength.z;
  col = mix(col, stoneIn, disc * strength.y);
  a = max(a, disc * strength.y);
  col = mix(col, line, lines * strength.x / max(0.001, max(a, lines * strength.x)));
  a = max(a, lines * strength.x);
  a *= 1.0 - smoothstep(reach * 0.25, reach, length(vAt));
  gl_FragColor = vec4(col, a * opacity);
  #include <colorspace_fragment>
}`,
    transparent: true,
    depthWrite: false,
  });
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(500, 500), mat);
  mesh.rotation.x = -Math.PI / 2;
  mesh.position.y = -0.01;
  mesh.renderOrder = -10;
  mesh.raycast = () => {};
  return mesh;
}
export function styleFloor(mat: THREE.ShaderMaterial): void {
  const u = mat.uniforms;
  (u.line.value as THREE.Color).set(pal.inlayLine);
  (u.discA.value as THREE.Color).set(pal.inlayA);
  (u.discB.value as THREE.Color).set(pal.inlayB);
  (u.slab.value as THREE.Color).set(pal.inlaySlab);
  (u.ground.value as THREE.Color).set(pal.floor);
  (u.strength.value as THREE.Vector3).set(pal.dark ? 0.34 : 0.6, pal.dark ? 0 : 0.3, pal.dark ? 0 : 0.6);
}

// ---------- the columns ----------
/** A platform with columns on it. */
export interface ColumnSite {
  id: string;
  /** what carries it (the team's pod, the Bench, the Brain): the columns follow when it is moved or turned */
  on: THREE.Object3D;
  /** the height it stands at */
  y: number;
  columns: ColumnSpot[];
  rotunda?: boolean;
}
interface Standing extends ColumnSite {
  tall: number;
  size: number;
  height: Float64Array;
  up: Uint8Array;
  /** when each starts to rise (performance.now()); 0: it already has */
  rises: Float64Array;
  x: number;
  z: number;
  spin: number;
}

export const rotundaSite = (on: THREE.Object3D): ColumnSite => ({
  id: 'brain',
  on,
  y: R_FLOOR,
  columns: ringColumns(R_RING, 1.77),
  rotunda: true,
});
export const teamSite = (id: string, on: THREE.Object3D, radius: number): ColumnSite => ({
  id: `team:${id}`,
  on,
  y: STYLOBATE,
  columns: teamColumns(radius),
});
export const benchSite = (on: THREE.Object3D, w: number, d: number, turn: number): ColumnSite => ({
  id: 'bench',
  on,
  y: 0.4,
  columns: benchColumns(w, d, turn),
});

type Part = 'base' | 'shaft' | 'ionic' | 'corinth' | 'lintel';

/** Every column on the map. */
export class Colonnade {
  readonly group = new THREE.Group();
  private sites: Standing[] = [];
  private parts: Partial<Record<Part, THREE.InstancedMesh>> = {};
  private room = 0;
  private az = NaN;
  private moving = true;
  private readonly fine: boolean;
  private readonly m = new THREE.Matrix4();
  private readonly shade = new THREE.Color();

  /** fine: fluted shafts (a slower computer gets smoother, cheaper ones) */
  constructor(fine: boolean) {
    this.fine = fine;
    this.group.userData.temple = true;
  }

  /** The platforms on the map now. Ones that were there keep their columns as they stand; new ones rise. */
  setSites(sites: ColumnSite[], still: boolean): void {
    const was = new Map(this.sites.map((s) => [s.id, s]));
    const now = performance.now() + 120;
    this.sites = sites.map((site, n) => {
      const count = site.columns.length;
      const old = was.get(site.id);
      const same = old?.columns.length === count;
      const rises = new Float64Array(count);
      if (!same && !still)
        for (let k = 0; k < count; k++)
          rises[k] = now + Math.min(n, 4) * 60 + riseDelay(k, count) * (site.rotunda ? 0.3 : 1);
      return {
        ...site,
        tall: site.rotunda ? R_COLUMN : TEAM_COLUMN,
        size: site.rotunda ? 1 : 0.9,
        height: same ? old.height : new Float64Array(count),
        up: same ? old.up : new Uint8Array(count),
        rises: same ? old.rises : rises,
        x: NaN,
        z: NaN,
        spin: NaN,
      };
    });
    const total = this.sites.reduce((sum, s) => sum + s.columns.length, 0);
    if (total > this.room || !this.parts.shaft) this.build(Math.max(total, 64));
    this.az = NaN;
    if (still) {
      // no motion: every column is where it belongs at the first look
      for (const s of this.sites) s.rises.fill(0);
      this.settle = true;
    }
  }
  private settle = false;

  /** How far the Brain's own columns have risen (the tallest of them): its dome stands on them. */
  get dome(): number {
    let most = 0;
    for (const s of this.sites) if (s.rotunda) for (const h of s.height) if (h > most) most = h;
    return most;
  }

  /** The theme changed: the same columns in the new stone. */
  restyle(): void {
    if (this.parts.shaft) this.build(this.room);
    this.az = NaN;
  }

  private build(room: number): void {
    this.clear();
    this.room = room;
    this.shade.set(pal.shade || 0xffffff);
    const make = (part: Part, geo: THREE.BufferGeometry, mat = stone()): void => {
      const mesh = new THREE.InstancedMesh(geo, mat, room);
      mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      mesh.frustumCulled = false;
      mesh.raycast = () => {}; // you click the people behind them
      mesh.castShadow = mesh.receiveShadow = true;
      mesh.count = 0;
      this.parts[part] = mesh;
      this.group.add(mesh);
    };
    make('base', baseGeometry());
    make('shaft', shaftGeometry(this.fine ? 16 : 7), shaftStone());
    make('ionic', ionicGeometry());
    make('corinth', corinthGeometry());
    make('lintel', lintelGeometry());
  }
  private clear(): void {
    for (const mesh of Object.values(this.parts)) {
      mesh.removeFromParent();
      mesh.geometry.dispose();
      (mesh.material as THREE.Material).dispose();
      mesh.dispose();
    }
    this.parts = {};
  }
  dispose(): void {
    this.clear();
    this.sites = [];
    this.group.removeFromParent();
  }

  /** Moves the columns on by dt seconds for a camera turned by az. True when something changed (shadows follow). */
  update(az: number, dt: number): boolean {
    let dirty = this.moving;
    const turned = az !== this.az;
    this.az = az;
    for (const s of this.sites) {
      const { x, z } = s.on.position;
      const spin = s.on.rotation.y;
      const moved = x !== s.x || z !== s.z || spin !== s.spin;
      if (!turned && !moved) continue;
      dirty = true;
      s.x = x;
      s.z = z;
      s.spin = spin;
      const c = Math.cos(spin);
      const sn = Math.sin(spin);
      for (let k = 0; k < s.columns.length; k++) {
        const { nx, nz } = s.columns[k];
        s.up[k] = standsTall(nx * c + nz * sn, -nx * sn + nz * c, az, s.up[k] === 1) ? 1 : 0;
      }
    }
    if (!dirty) return false;
    const now = performance.now();
    this.moving = false;
    for (const s of this.sites)
      for (let k = 0; k < s.height.length; k++) {
        if (s.rises[k] > now) {
          this.moving = true;
          continue;
        }
        const goal = s.up[k] ? 1 : STUMP;
        if (s.height[k] === goal) continue;
        s.height[k] = this.settle ? goal : easeColumn(s.height[k], goal, dt);
        if (s.height[k] !== goal) this.moving = true;
      }
    this.settle = false;
    this.write();
    return true;
  }

  private write(): void {
    const { base, shaft, ionic, corinth, lintel } = this.parts;
    if (!base || !shaft || !ionic || !corinth || !lintel) return;
    const e = this.m.elements;
    let n = 0;
    let caps = 0;
    let leaves = 0;
    let beams = 0;
    for (const s of this.sites) {
      const c = Math.cos(s.spin);
      const sn = Math.sin(s.spin);
      const k0 = s.columns.length;
      const capH = s.rotunda ? CORINTH_H : IONIC_H * s.size;
      const footH = BASE_H * s.size;
      for (let k = 0; k < k0; k++) {
        const h = s.height[k];
        if (h <= 0) continue;
        const col = s.columns[k];
        const x = s.x + col.x * c + col.z * sn;
        const z = s.z - col.x * sn + col.z * c;
        // its front faces out from the platform
        const nx = col.nx * c + col.nz * sn;
        const nz = -col.nx * sn + col.nz * c;
        // while it rises out of the floor the foot grows in too
        const grow = s.size * Math.min(1, h / STUMP);
        const cap = capitalShare(h);
        const long = Math.max(0.02, s.tall * h - footH - capH * cap);
        // (one matrix for all three: only their size and the height they start at differ)
        e[0] = nz * grow;
        e[1] = 0;
        e[2] = -nx * grow;
        e[4] = 0;
        e[6] = 0;
        e[8] = nx * grow;
        e[9] = 0;
        e[10] = nz * grow;
        e[12] = x;
        e[14] = z;
        e[5] = grow;
        e[13] = s.y;
        base.setMatrixAt(n, this.m);
        e[5] = long;
        e[13] = s.y + footH;
        shaft.setMatrixAt(n, this.m);
        if (!pal.dark) {
          // by day the columns under the dome stand in its shade
          tone.set(0xffffff);
          if (s.rotunda) tone.lerp(this.shade, Math.min(1, Math.max(0, (h - STUMP) / (1 - STUMP))));
          base.setColorAt(n, tone);
          shaft.setColorAt(n, tone);
        }
        if (cap > 0) {
          e[0] *= cap;
          e[2] *= cap;
          e[8] *= cap;
          e[10] *= cap;
          e[5] = grow * cap;
          e[13] = s.y + footH + long;
          if (s.rotunda) {
            if (!pal.dark) corinth.setColorAt(leaves, tone);
            corinth.setMatrixAt(leaves++, this.m);
          } else ionic.setMatrixAt(caps++, this.m);
        }
        n++;
        if (s.rotunda) continue;
        // the beam to the next column lies there only while both stand
        const j = (k + 1) % k0;
        const both = Math.min(h, s.height[j]);
        const laid = Math.min(1, Math.max(0, (both - 0.9) / 0.1));
        if (laid <= 0) continue;
        const next = s.columns[j];
        const dx = (next.x - col.x) * c + (next.z - col.z) * sn;
        const dz = -(next.x - col.x) * sn + (next.z - col.z) * c;
        const len = Math.hypot(dx, dz) || 1;
        const over = 1 + 0.07 / len;
        // (run backwards, so that up and outwards make it a turn and not a mirror image)
        e[0] = -dx * over;
        e[1] = 0;
        e[2] = -dz * over;
        e[4] = 0;
        e[5] = laid;
        e[6] = 0;
        // outwards: a quarter turn from the way it runs
        e[8] = (dz / len) * s.size;
        e[9] = 0;
        e[10] = (-dx / len) * s.size;
        e[12] = x + dx / 2;
        e[13] = s.y + s.tall * both;
        e[14] = z + dz / 2;
        lintel.setMatrixAt(beams++, this.m);
      }
    }
    base.count = shaft.count = n;
    ionic.count = caps;
    corinth.count = leaves;
    lintel.count = beams;
    for (const mesh of [base, shaft, ionic, corinth, lintel]) {
      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    }
  }
}

/** The top of a team's beams over the ground (what has to fit on screen). */
export const TEAM_TOP = STYLOBATE + TEAM_COLUMN + LINTEL_H;

/** The Brain's glow inside the dome is warm stone by night: a little of the accent, mostly lamp light. */
export const lampTone = (): string => mix(pal.accent, '#ffe2ad', 0.55);
