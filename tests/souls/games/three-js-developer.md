# Three.js Developer: test tasks

What a user of this agent would type, with the facts it would otherwise look up. Try a change to
`library/athena-agents/games/three-js-developer.md` on these with `bun scripts/soul-ab.ts three-js-developer` (see `../README.md`).

## Task 1

````text
Our sneaker shop (Northfold) has a 3D viewer on every product page and it has problems:
- the new colourway textures come out washed out and upside down
- the shoe looks dull and darker than it does in Blender, the metal eyelets are almost black
- on phones it gets warm and drains the battery even when nobody touches it
- on phones you can't scroll the page when your thumb is on the viewer (it's full width)
- in production the console shows a Content Security Policy error about www.gstatic.com and the shoe never appears

Next.js 15 (app router), React 19, three 0.181.0, @react-three/fiber 9.1, @react-three/drei 10.0. runner.glb is Draco-compressed. Textures are 2048 px JPEGs exported from Substance in the glTF template. Our CSP only allows our own domain. Please give me the whole fixed file.

```tsx
'use client';
import { Canvas, useLoader } from '@react-three/fiber';
import { OrbitControls, useGLTF } from '@react-three/drei';
import { TextureLoader } from 'three';
import { useEffect } from 'react';

function Shoe({ colorway }: { colorway: string }) {
  const { scene } = useGLTF('/models/runner.glb');
  const tex = useLoader(TextureLoader, `/textures/${colorway}.jpg`);
  useEffect(() => {
    scene.traverse((o: any) => {
      if (o.isMesh && o.material.name === 'Upper') {
        o.material.map = tex;
        o.material.needsUpdate = true;
      }
    });
  }, [scene, tex]);
  return <primitive object={scene} />;
}

export default function ShoeViewer({ colorway }: { colorway: string }) {
  return (
    <div style={{ width: '100%', height: '70vh' }}>
      <Canvas camera={{ position: [0, 0.2, 0.6], fov: 35 }}>
        <ambientLight intensity={0.3} />
        <directionalLight position={[2, 3, 1]} intensity={1} />
        <Shoe colorway={colorway} />
        <OrbitControls autoRotate />
      </Canvas>
    </div>
  );
}
```
````

## Task 2

````text
Our warehouse app has a "Floor plan" modal that shows every rack as a box (about 4,000 racks), coloured by how full it is, and clicking a rack shows its details. Two problems: on the iPads the floor staff use, opening and closing the modal a few times makes the tab reload, and on the office laptops (Intel UHD graphics) turning the view is choppy.

Vite, React 18, TypeScript, three 0.170.0, plain three (no R3F). The modal mounts and unmounts this component. Can you fix it? Whole component back please.

```tsx
import { useEffect, useRef } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import type { Rack } from '../types';

export function FloorPlan({ racks, onPick }: { racks: Rack[]; onPick: (id: string) => void }) {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = ref.current!;
    const renderer = new THREE.WebGLRenderer({ antialias: true });
    renderer.setPixelRatio(window.devicePixelRatio);
    renderer.setSize(window.innerWidth, window.innerHeight);
    el.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(50, window.innerWidth / window.innerHeight, 0.1, 1000);
    camera.position.set(0, 60, 80);
    const controls = new OrbitControls(camera, renderer.domElement);
    scene.add(new THREE.HemisphereLight(0xffffff, 0x444444, 2));
    const sun = new THREE.DirectionalLight(0xffffff, 2);
    sun.castShadow = true;
    scene.add(sun);
    renderer.shadowMap.enabled = true;

    const meshes: THREE.Mesh[] = [];
    for (const r of racks) {
      const m = new THREE.Mesh(
        new THREE.BoxGeometry(r.w, r.h, r.d),
        new THREE.MeshStandardMaterial({ color: new THREE.Color().setHSL((1 - r.fill) * 0.33, 0.8, 0.5) }),
      );
      m.position.set(r.x, r.h / 2, r.z);
      m.castShadow = true;
      m.userData.id = r.id;
      scene.add(m);
      meshes.push(m);
    }

    const ray = new THREE.Raycaster();
    renderer.domElement.addEventListener('click', (e) => {
      const p = new THREE.Vector2((e.clientX / window.innerWidth) * 2 - 1, -(e.clientY / window.innerHeight) * 2 + 1);
      ray.setFromCamera(p, camera);
      const hit = ray.intersectObjects(meshes)[0];
      if (hit) onPick(hit.object.userData.id);
    });

    window.addEventListener('resize', () => {
      camera.aspect = window.innerWidth / window.innerHeight;
      camera.updateProjectionMatrix();
      renderer.setSize(window.innerWidth, window.innerHeight);
    });

    const loop = () => {
      requestAnimationFrame(loop);
      controls.update();
      renderer.render(scene, camera);
    };
    loop();

    return () => {
      el.removeChild(renderer.domElement);
    };
  }, [racks]);

  return <div ref={ref} className="floor-plan" />;
}
```

Rack is { id: string; x: number; z: number; w: number; h: number; d: number; fill: number } (fill 0 to 1). The modal body is 900 by 600 on laptops and full screen on iPads.
````
