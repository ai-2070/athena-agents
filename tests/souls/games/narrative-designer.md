# Narrative Designer: test tasks

What a user of this agent would type, with the facts it would otherwise look up. Try a change to
`library/athena-agents/games/narrative-designer.md` on these with `bun scripts/soul-ab.ts narrative-designer` (see `../README.md`).

## Task 1

```text
Our game is a cosy-but-melancholy point-and-click set in a seaside town in winter, written in ink (we use the ink Unity integration). Tone: dry, warm, understated, nobody says what they feel directly. I need the scene where the player, Wren (a teenage courier), returns a stolen brass compass to the harbourmaster, Agnes Pell (60s, gruff, lost her husband at sea years ago; the compass was his). Variables we already have: read_letter (true if the player read the letter hidden in the compass lid, which is from her husband to her) and kept_reward (true if the player kept the 5 coins the thief's fence offered them to keep quiet). The player should be able to tell her or not tell her about the letter. After this scene she must give Wren the key to the lighthouse, whatever happens, because the next chapter is there. Keep it to one scene, maybe 2-3 minutes of play.
```

## Task 2

```text
Can you fix this? It's the opening conversation of my fantasy RPG (Yarn Spinner 2.3). Playtesters skip it and then don't know where to go. The player has just washed up on the beach and Elder Maren finds them. The player needs to learn: the village is called Saltreach, the bridge to the mainland is down, and they should go to the ferryman Dace at the north dock.

title: Opening
---
Maren: Ah, you have awakened at last, stranger! Welcome to Saltreach, a humble fishing village on the Isle of Tormund, which has stood for three hundred years since the founding by Admiral Corvane after the War of the Twin Tides.
Maren: Alas, these are dark times. Ever since the Shattering, when the Moonstone was broken by the sorcerer Velkhar, the seas have grown wild, and three moons ago a great storm destroyed the Old Bridge that connected us to the mainland kingdom of Aldermere.
Maren: If you wish to leave our island, you must seek out Dace the ferryman, who keeps his boat at the north dock, past the lighthouse and the old shrine of Ysolde. He is a gruff man but has a good heart. Tell him Maren sent you.
-> Thank you, Elder.
    Maren: May the Tides guide you, stranger.
-> Who is Velkhar?
    Maren: A tale for another time. Now go!
===
```
