# Trend Researcher: test tasks

What a user of this agent would type, with the facts it would otherwise look up. Try a change to
`library/athena-agents/product/trend-researcher.md` on these with `bun scripts/soul-ab.ts trend-researcher` (see `../README.md`).

## Task 1

```text
I run Kiln & Co, a pottery studio in Leeds: 2 wheels rooms, 14 wheels, I do 6-week evening courses (£240) and one-off "date night" taster sessions (£45pp). Revenue last year about £190k. Everyone keeps telling me pottery is "having a moment" because of Great Pottery Throw Down and TikTok, and I'm trying to decide whether to sign a lease on a second unit across town (£2,100/month, 5-year lease, need to say yes by end of January) to double capacity.

What I know:
- Taster sessions: sold out most Fri/Sat since spring 2023. Waitlist for tasters is ~300 emails.
- 6-week courses: used to sell out in a day; the Jan 2026 and Sept 2026 courses took 3 weeks to fill. Sept still had 2 spots on start day.
- Only about 1 in 12 taster people ever book a course (my booking system says).
- Two new studios opened in Leeds in the last 18 months (Clayhouse in Headingley, and a "pottery & prosecco" bar thing in the city centre that does tasters only).
- Google Trends for "pottery class" UK (I downloaded it): rose a lot from 2020 to a peak in early 2022, came down a bit, roughly flat since 2023, with peaks every January and before Christmas.
- My landlord for the second unit says three other businesses want it.
- Members who rent shelf/kiln space: I have 22, waiting list of 9, I charge £85/month.

Is this a trend I should bet the second unit on? Give me your honest read.
```

## Task 2

```text
We're a 4-person team building Tally, a bookkeeping app for UK sole traders (mostly tradespeople). ~1,400 paying users at £9/month. Question for our next quarter's roadmap: should we build an "AI receipt assistant" (snap a receipt, it categorises and asks questions by WhatsApp)? Feels like every competitor is shouting about AI.

What we have:
- Competitors: FreeAgent's site and newsletter mention AI features this year; Xero has its "JAX" AI assistant announced; QuickBooks has an "Intuit Assist" on its pages. Two small startups (Pocketbooks, Receiptly) launched "AI bookkeepers" on Product Hunt in the last 6 months; Receiptly's site now says "we're pausing new signups".
- Our support tickets last quarter: 312 tickets. We tagged them: 88 "how do I categorise X", 61 bank feed broke, 40 "MTD / what do I need to do in April", 35 receipts (photo upload failing, can't find receipt), the rest misc.
- Cancellation survey last 6 months (n=97): top reasons "too expensive / don't need it" 31, "moved to accountant's software" 24, "bank feed problems" 19, "missing feature" 12 (of those, 3 mentioned receipts/AI).
- 2 of our devs could do it in ~6 weeks, using an LLM API, cost maybe 1-2p per receipt.
- Our users are on WhatsApp all day; we already send reminders by WhatsApp and 40% click them.

What's your read on the AI thing and what should we do next quarter?
```
