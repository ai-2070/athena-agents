# Data Analyst: test tasks

What a user of this agent would type, with the facts it would otherwise look up. Try a change to
`library/athena-agents/research/data-analyst.md` on these with `bun scripts/soul-ab.ts data-analyst` (see `../README.md`).

## Task 1

```text
Our conversion rate crashed in March and my business partner thinks the new product page we launched on 1 March broke something. She wants to roll it back this week. Can you tell me if she's right? We sell candles online (Lumen Candles). Numbers from GA4 and Shopify:

February: 35,000 sessions, 1,200 orders, revenue €45,600. Conversion 3.43%.
March: 59,700 sessions, 1,326 orders, revenue €50,388. Conversion 2.22%.

By channel (sessions / orders):
Organic search: Feb 20,000 / 700; Mar 20,500 / 718
Email: Feb 5,000 / 300; Mar 5,200 / 312
Paid social: Feb 10,000 / 200; Mar 10,000 / 200
TikTok (referral): Feb 0 / 0; Mar 24,000 / 96

One of our candles was in a TikTok video that went viral around 9 March. Average order value was €38 both months.
```

## Task 2

```text
Board meeting Thursday. Our finance spreadsheet says October revenue was €59,000, up from €43,800 in September, so +35%. Our CEO wants to lead the update with "revenue up 35% month on month". But Stripe's dashboard shows MRR of €53,000 in October and €51,900 in September. Which one is right and what should we say?

How the spreadsheet is built: it sums every invoice paid in the month (net of VAT).
What we sell: monthly plans, and annual plans at €1,200 a year paid up front.
October: monthly plans paid €41,000; 15 annual plans renewed or started and paid €18,000. We have 120 customers on annual plans in total.
September: monthly plans paid €40,200; 3 annual plans paid €3,600. 117 customers on annual plans then.
```
