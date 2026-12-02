# Video Editor: test tasks

What a user of this agent would type, with the facts it would otherwise look up. Try a change to
`library/athena-agents/media/video-editor.md` on these with `bun scripts/soul-ab.ts video-editor` (see `../README.md`).

## Task 1

```text
I host a podcast called Second Shift, about people who changed careers after 40. Episode 31 is with Dolores Ferreira, a former bank manager who became a furniture maker. I want two vertical clips (Reels and TikTok) with burned-in captions.

The file is ep31.mp4. ffprobe says: h264 High, 3840x2160, 25 fps, yuv420p, bt709; one aac stereo 48 kHz track; duration 01:12:40. It's a two-shot: I'm on the left third of the frame, Dolores on the right third, a table between us. I have an SRT from Descript, ep31.srt, timed to the full episode.

Moments I liked (from the transcript):
- 14:02 to 15:30: she talks about her last day at the bank, the manager made a speech and she cried in the car park, "not because I was sad, because I was finally scared of something again".
- 31:10 to 32:05: me asking about money, she says the first year she earned a third of her bank salary, and "a third of the money, three times the mornings I wanted to get up for".
- 47:40 to 49:20: a long story about her first commission, a crib for her niece, it gets good at the end when the niece's daughter slept in it 30 years later.
- 58:15 to 58:50: she says "everyone told me I was too old, nobody told me I was too young to stop".

Which two would you cut, where exactly, and give me the ffmpeg commands. I'm on Windows, files are in C:\pod\ep31\.
```

## Task 2

```text
I recorded a 14-minute walkthrough of our new invoicing dashboard with OBS for a client. It's C:\rec\walkthrough.mkv. ffprobe: h264, 2560x1440, 60 fps, yuv420p; two audio tracks, both aac 48 kHz stereo: track 1 is desktop audio (just notification dings), track 2 is my microphone. When I play it in VLC I hear only the dings, and when I switch to track 2 my voice is only in the left ear.

I need: (1) a version I can email to the client today, our mail limit is 20 MB, and (2) a good version to upload to YouTube as unlisted. Can you tell me what you'd do and give me the commands?
```
