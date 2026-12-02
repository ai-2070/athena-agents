# Scene Builder: test tasks

What a user of this agent would type, with the facts it would otherwise look up. Try a change to
`library/athena-agents/games/scene-builder.md` on these with `bun scripts/soul-ab.ts scene-builder` (see `../README.md`).
The tasks carry the part of the scene instructions the dashboard would give the agent.

## Task 1

```text
I'd like our Station's scene to be a city at night: the Brain is a tall tower in the middle, each team is a block of buildings around it, and each agent is a window that lights up when it's working. We have 3 teams and 14 agents right now, but the agency next door uses the same setup with 40 agents and 6 teams. Write me the scene (index.html and main.js).

How a scene works (from the docs):
- It runs sandboxed: no network, no fetch outside its own folder, no localStorage (Athena.store instead). Files: at most 64, 8 MB each.
- three.js comes from the Station: an import map with "three": "/scene-lib/three/three.module.js" and "three/addons/": "/scene-lib/three/addons/".
- import { Athena } from '/scene-lib/athena-scene.js'. Athena.onState(s => …) gives { project, brain: { status }, teams: [{ id, name, color, emoji, members, lead, working, queued }], agents: [{ id, name, emoji, color, engine, status: idle|working|needs, now, teams }], needsYou }: draw everything from it and keep things by id. Athena.onEvent(e => …) for animation (run-start, run-end, tool, handoff, message, needs, brain). Athena.onTheme(t => …): theme light|dark, accent, reducedMotion, quality. Athena.onPause(paused => …): stop drawing while paused.
- On click: Athena.pick('agent'|'team'|'brain', id) opens the Station's panel; hover: Athena.hover(kind, id) or Athena.hover(null).
- Labels: call Athena.anchors([{ kind, id, x, y }, …]) each frame with where things are on screen (in the scene's pixels, for what is visible) and the Station draws its own labels there, clickable. Then draw no labels of your own.
- Athena.setCapture(() => { renderer.render(scene, camera); return renderer.domElement.toDataURL('image/png'); }) so a picture can be taken.
- Call Athena.ready() once set up. A scene that throws before that (or in the 5 seconds after), never calls it, or freezes the page counts as not loading.
- It should read well in light and dark, with one agent or fifty, and with no teams.
```

## Task 2

````text
Our scene (the planets one, I changed it a lot) has problems: every few seconds everything flickers, after an hour on my laptop the fan is loud and it gets slow, and when an agent needs me I don't notice at all. Here's main.js. Fix it please, whole file.

```js
import * as THREE from 'three';
import { Athena } from '/scene-lib/athena-scene.js';

const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setPixelRatio(window.devicePixelRatio);
renderer.setSize(innerWidth, innerHeight);
document.body.appendChild(renderer.domElement);
const scene = new THREE.Scene();
scene.background = new THREE.Color('#05060a');
const camera = new THREE.PerspectiveCamera(45, innerWidth / innerHeight, 0.1, 500);
camera.position.set(0, 30, 50);
camera.lookAt(0, 0, 0);
scene.add(new THREE.AmbientLight(0xffffff, 0.4));
const sunLight = new THREE.PointLight(0xffeedd, 400);
scene.add(sunLight);

let planets = [];
const colours = { working: '#3fb950', needs: '#d29922', idle: '#8b949e' };

Athena.onState((s) => {
  for (const p of planets) scene.remove(p);
  planets = [];
  const sun = new THREE.Mesh(new THREE.SphereGeometry(4, 64, 64), new THREE.MeshBasicMaterial({ color: '#ffcc66' }));
  scene.add(sun);
  planets.push(sun);
  s.agents.forEach((a, i) => {
    const m = new THREE.Mesh(
      new THREE.SphereGeometry(1, 64, 64),
      new THREE.MeshStandardMaterial({ color: colours[a.status] }),
    );
    m.userData = { id: a.id, orbit: 8 + i * 3, speed: 0.2 + Math.random() * 0.3 };
    scene.add(m);
    planets.push(m);
    const label = document.createElement('div');
    label.className = 'label';
    label.textContent = a.name;
    document.body.appendChild(label);
    m.userData.label = label;
  });
});

addEventListener('click', (e) => {
  const ray = new THREE.Raycaster();
  ray.setFromCamera(new THREE.Vector2((e.clientX / innerWidth) * 2 - 1, -(e.clientY / innerHeight) * 2 + 1), camera);
  const hit = ray.intersectObjects(planets)[0];
  if (hit && hit.object.userData.id) Athena.pick('agent', hit.object.userData.id);
});

function frame(t) {
  requestAnimationFrame(frame);
  for (const p of planets) {
    if (!p.userData.orbit) continue;
    const a = (t / 1000) * p.userData.speed;
    p.position.set(Math.cos(a) * p.userData.orbit, 0, Math.sin(a) * p.userData.orbit);
    const v = p.position.clone().project(camera);
    p.userData.label.style.transform = `translate(${(v.x + 1) * innerWidth / 2}px, ${(1 - v.y) * innerHeight / 2}px)`;
  }
  renderer.render(scene, camera);
}
requestAnimationFrame(frame);
Athena.ready();
```

The Athena API (from the docs): Athena.onState(s => …) with { brain: { status }, teams: [...], agents: [{ id, name, color, status: idle|working|needs, now, teams }], needsYou }, keep things by id; Athena.onEvent(e => …) (run-start, run-end, tool, handoff, message, needs, brain); Athena.onTheme(t => …) with theme light|dark, accent, reducedMotion, quality; Athena.onPause(paused => …): stop drawing while paused; Athena.pick(kind, id); Athena.hover(kind, id) / Athena.hover(null); Athena.anchors([{ kind, id, x, y }, …]) each frame and the Station draws the labels; Athena.setCapture(fn); Athena.ready().
````
