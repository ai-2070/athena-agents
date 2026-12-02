# 3D Artist: test tasks

What a user of this agent would type, with the facts it would otherwise look up. Try a change to
`library/athena-agents/media/3d-artist.md` on these with `bun scripts/soul-ab.ts 3d-artist` (see `../README.md`).

## Task 1

```text
We're about to launch a ceramic pour-over coffee dripper on Kickstarter. It doesn't exist yet, but our designer modelled it in Blender at real size: C:\work\dripper\dripper.blend, one object "Dripper" (9.5 cm tall, cone with a 14 cm flange on top) with two material slots, "Glaze" and "Bisque", both still default grey. The glaze is a matte finish in our brand green #2F5D50; the bisque (top rim and base ring) is unglazed stoneware, warm off-white and slightly rough. Nothing else is in the file.

I need a hero image for the campaign page (1600x900, warm and calm, light background, maybe on a wooden counter with a mug beside it) and a square version for Instagram. The green has to look like our green. I have Blender 4.5 on Windows with an NVIDIA RTX card. Can you plan the shot and give me the settings for the materials, lighting, camera and render? I know Blender a bit and will set it up myself.
```

## Task 2

```text
I made a desk hook in Blender (file C:\Users\mira\Documents\hook.blend) to 3D print on my Prusa MK4 in PETG. It's three objects: "Plate" (a flat rectangle that screws under the desk), "Arm" (a bent cylinder) and "Tip" (a sphere at the end). They overlap where they meet. I modelled it with Blender's default units and it's about 0.06 units wide.

When I export to STL and open it in PrusaSlicer, it's tiny (0.06 mm), and when I scale it up PrusaSlicer says there are open edges and "errors detected". The plate is just a plane I extruded the edges of, I think. It needs to hold headphones, about 350 g.

Can you give me a script that fixes it and exports an STL that prints at the right size, and tell me what else I should check?
```
