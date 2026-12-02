# World Builder: test tasks

What a user of this agent would type, with the facts it would otherwise look up. Try a change to
`library/athena-agents/games/world-builder.md` on these with `bun scripts/soul-ab.ts world-builder` (see `../README.md`).

## Task 1

```text
Can you add a harbour to our world? A wooden jetty out into the water, a few fishing boats, a little fish market, people working, and a lighthouse. Before you build anything, show me the plan and the actual calls you'd make, so I can say yes.

From WORLD.md:
# Lantern Bay
Theme and meaning: a fishing town where the agents are the townsfolk; the bay is where finished work comes in.
Look: dusk, warm lanterns against a cool blue sky. Weathered wood, stone, roof tile. Accent: "harbour blue" shutters.
Places: Old town (Mara): stone houses and a square, west of the Brain.
Story so far: 3 Nov, Mara built the old town.

What world_info says right now:
World "Lantern Bay", voxel size 0.25. Time of day: dusk preset (sun azimuth 300, elevation 10), fog 0.15, bloom 0.6.
Brain at 0, 0, 0 (keep clear within 5). Writers' platform (team:writers) at 14, 0, 6, radius 7, desks on it. Research platform (team:research) at -6, 0, -16, radius 6.
Your plot: the ring 7 to 12 from the Writers' platform's centre.
Objects: "Bay ground" (the Brain, 0.5): land from x -30 to 22, z -25 to 25, at y 0; water from x 22 to 40 at y -1. "Old town" (Mara, 0.25) around -14, 0, -4.
Prefabs: "Townsperson" (Mara, 0.1, 1.7 tall, material "shirt" for swaps, 3 poses: standing, walking, sitting), "Street lamp" (Mara, 0.125, 2.4 tall, lantern top).
Palette: stock materials plus "harbour blue" (Mara, shutters), "shirt" (Mara), "old stone" (Mara, the town's walls).
Budget: 1,240,000 of 4,000,000 voxels, 380 of 20,000 copies, 5 of 32 lights, 1 of 24 effects.
```

## Task 2

```text
Our night market by the Research team looks like a mess and I can barely find my agents in it anymore. Tell me what's wrong and what you'd change, with the calls. Also, while you're at it, make all the stone darker, it looks too clean.

What's there (Ines built most of it last week, Theo did the ground):
- Time of day: night preset, fog density 0.6, bloom 1.8, tiltShift 0.7.
- Research platform (team:research) at 10, 0, 10, radius 6, desks on its south-east side.
- "Night market" (Ines, 0.25): a grid of 6 by 6 stalls, all the same, same turn, evenly spaced, around 10, 0, -4.
- 40 copies of "Paper lantern" (Ines) in an even grid over the market, all glowing the same orange.
- "Pagoda" (Ines, 0.25): 9 tall, at 15, 0, 15, right next to the Research desks.
- Three "Watch tower" objects (Ines), each 8 tall, at -2, 0, -10 / 10, 0, -14 / 22, 0, -10.
- "Market ground" (Theo, 0.5): flat stone, ends in a straight edge on all four sides.
- The material "stone" is used by Ines (stalls, pagoda base), Theo (the ground) and Mara (the old town, elsewhere).
- WORLD.md's Look: "night, red and gold lanterns, damp stone, a festival feel."
```
