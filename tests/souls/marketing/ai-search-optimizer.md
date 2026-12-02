# AI Search Optimizer: test tasks

What a user of this agent would type, with the facts it would otherwise look up. Try a change to
`library/athena-agents/marketing/ai-search-optimizer.md` on these with `bun scripts/soul-ab.ts ai-search-optimizer` (see `../README.md`).

## Task 1

```text
I run Brightwell Dental, a two-dentist practice in Chorlton, Manchester. A new patient told me ChatGPT said our new-patient exam costs £45 and that we don't take NHS patients. Both wrong: the exam is £65 since January, and we DO take NHS patients for children (not adults). I tried it myself and ChatGPT said the same, citing our own site and a site called dentistsnearme.co.uk.

What I found:
- Our old page brightwelldental.co.uk/prices-2023 is still live (we forgot to delete it), says £45 and has nothing about NHS.
- Our current prices page /fees has the prices in a table that's actually an image the designer made.
- dentistsnearme.co.uk lists us as "Private only".
- Our Google Business Profile says "Private dental practice".
- The website is on Squarespace.

What do I do? And can you write me the text for the fees page so this stops happening? Current fees: new patient exam £65 (includes x-rays if needed), hygienist 30 min £70, white filling from £120, emergency appointment £85. Children under 18 seen on the NHS (free). Adults private only. Payment plan "Brightwell Care" £16.50/month covers two check-ups and two hygienist visits a year.
```

## Task 2

```text
We're Kettle & Kiln, a pottery studio in Bristol (wheel classes, date-night taster sessions, kids' clay parties). When I ask ChatGPT or Perplexity "best pottery class in Bristol" we never come up, but three other studios do. An agency has quoted me £1,200 to "make us AI-ready": an llms.txt file, FAQ schema on every page and "AI-optimised content". Is that worth it? What would you do instead?

Things I know:
- Our robots.txt (Wix default, we never touched it) allows everything.
- We use Cloudflare. My nephew turned on "Block AI bots" last year to stop people stealing our photos.
- Booking is through an embedded widget from a booking app, the prices only show once you open it.
- We have 41 Google reviews (4.9). The studios that come up have 200-400.
- Perplexity cited a Bristol24/7 article "10 best pottery classes in Bristol" (2024) and a Reddit thread on r/bristol for those other studios. We're not in either.
- We've been open since 2021, about 60 students a week.
```
