# Image Maker: test tasks

What a user of this agent would type, with the facts it would otherwise look up. Try a change to
`library/athena-agents/media/image-maker.md` on these with `bun scripts/soul-ab.ts image-maker` (see `../README.md`).

## Task 1

```text
I need the hero image for our app's new landing page. The app is Tidewater: tide and weather times for small-boat fishermen on the Maine coast. The hero is 2400x1000 on desktop, the headline and the download buttons sit over the left 40%. I'd love an early-morning harbour with a small lobster boat heading out, and the boat's name "TIDEWATER" painted on the hull would be a great touch.

I have two workflows in ComfyUI. Here's what describe gave me:

flux-dev-basic: loader UNETLoader "flux1-dev-fp8.safetensors", DualCLIPLoader "t5xxl_fp8_e4m3fn.safetensors" + "clip_l.safetensors". prompts.positive: node 6 (CLIPTextEncode). prompts.negative: null. KSampler node 31: seed, steps 20, cfg 1.0, sampler euler, scheduler simple. FluxGuidance node 35: guidance 3.5. EmptySD3LatentImage node 27: width 1024, height 1024, batch_size 1. Upscale: none.

sdxl-juggernaut: CheckpointLoaderSimple "juggernautXL_v9.safetensors". prompts.positive: node 6, prompts.negative: node 7. KSampler node 3: seed, steps 30, cfg 7, dpmpp_2m karras. EmptyLatentImage node 5: 1024x1024, batch 1. Has a 4x-UltraSharp upscale branch (node 12).

Which one would you use, what exactly would you send (prompt, negative, inputs), and how do you get to 2400x1000?
```

## Task 2

```text
We're a small charity running a repair café in Lisbon (Café Conserto, Saturdays in a community hall in Arroios). For our annual report I need four spot illustrations, square, printed about 9 cm wide: a volunteer fixing a toaster with an older woman watching, someone fixing a bike, a man sewing a torn jacket, and a kid holding up a lamp that works again. I'd like them in the style of Oliver Jeffers, that loose, warm, hand-drawn picture-book look.

My ComfyUI workflow is "sdxl-illustration": checkpoint "dreamshaperXL_v21TurboDPMSDE.safetensors", positive node 6, negative node 7, KSampler node 3 (seed, steps 30, cfg 7, sampler dpmpp_sde, scheduler karras), EmptyLatentImage node 5 at 1024x1024, batch 1.

Give me the four prompts and the settings, and tell me how you'd keep them looking like one set.
```
