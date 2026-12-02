# Technical Artist: test tasks

What a user of this agent would type, with the facts it would otherwise look up. Try a change to
`library/athena-agents/games/technical-artist.md` on these with `bun scripts/soul-ab.ts technical-artist` (see `../README.md`).

## Task 1

```text
Unity 6 (6000.0 LTS), URP, Android. Our target low-end phone is a Samsung Galaxy A15 (Mali-G57 MC2). Frame rate is fine in town (around 30 fps, which is our target) but drops to about 18-20 fps when the player walks into the forest. From a development build with the Unity profiler connected: CPU main thread ~14 ms, GPU ~50 ms in the forest. In town GPU is ~27 ms. Setting render scale from 1.0 to 0.5 in the forest took GPU to ~28 ms. The forest has about 1,200 trees (6 tree prefabs, GPU instancing on), each with a trunk and leaf cards. Leaves use one Shader Graph material: alpha clip at 0.5, two-sided, 4 texture samples (albedo, normal, a mask, a noise texture for wind), wind done in the vertex stage. There's also a full-screen fog post effect and bloom on. What do I do?
```

## Task 2

```text
Every prop our artists make in Blender 4.2 comes into Unreal 5.4 wrong and they fix it by hand each time: it arrives 100 times too small (or sometimes right and sometimes tiny, depending on who exported), lying on its back rotated 90 degrees, and the normal maps make the bumps look like dents. Our setup: Blender scene units are default metric, unit scale 1.0. Artists export FBX with mostly default settings (Forward -Z, Up Y, Apply Scalings "All Local", some tick "Apply Unit", some don't). Textures are made in Substance 3D Painter with the "Unity HD Render Pipeline (Metallic Standard)" export preset because that's what someone picked years ago; the project normal map format setting is OpenGL. In Unreal they import with default FBX import options. There are 6 artists and about 400 props so far. I want this fixed properly, for good.
```
