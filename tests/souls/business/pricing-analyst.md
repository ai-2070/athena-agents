# Pricing Analyst: test tasks

What a user of this agent would type, with the facts it would otherwise look up. Try a change to
`library/athena-agents/business/pricing-analyst.md` on these with `bun scripts/soul-ab.ts pricing-analyst` (see `../README.md`).

## Task 1

```text
I'm a freelance bookkeeper (just me, sole trader, Bristol). I charge clients a flat £95/month for monthly bookkeeping + VAT returns where needed. I have 26 clients. I'm working ~50 hrs/week and still behind and I think I'm undercharging but I'm scared of losing people.

Some numbers:
- My time per client per month (I tracked Oct + Nov): 11 clients take about 1.5 hrs, 9 take about 3 hrs, 6 take 5+ hrs (these are the VAT-registered ones with lots of transactions, 2 of them are messy and send me shoeboxes of receipts).
- Software: I pay Xero partner + Dext, roughly £14/client/month all in.
- I want to take home about £45k a year before tax, and I'd like to work 40 hrs a week max, with 5 weeks off a year.
- About a third of my week goes on admin, chasing clients, my own marketing, CPD.
- Nobody has ever complained about my price. Two prospects this year said "that's really reasonable".
- Local competitors: one firm on their website says "from £150/month", another says "packages from £120 + VAT" (I'm not VAT registered).
- Clients are mostly tradespeople and small shops. Most are on rolling monthly with 30 days' notice in my engagement letter. My letter says I can review fees with 30 days notice.

What should I charge? And how do I do it without losing everyone?
```

## Task 2

```text
We sell Rota Rabbit, a staff scheduling app for independent cafés and restaurants. £24/month per location, flat, unlimited staff. ~640 paying locations, mostly 1-location businesses, a few small chains (biggest has 9 sites). We just added SMS shift reminders and it costs us about 4p per SMS; some customers with 40+ staff are sending thousands a month and our Twilio bill went from £300 to £2,100 last month. Our other costs per location are tiny (hosting ~£1).

Data:
- Staff per location: median 11, but 60 locations have 30+ staff.
- SMS last month: total 52,000 messages. The top 50 locations sent 31,000 of them.
- Churn ~2.5%/month, mostly tiny cafés closing.
- Competitors: one charges per staff member (£2.50/user/month), another has tiers £19 / £49 / £89 by number of staff.
- We've never raised prices in 3 years. Signup page says "£24/month, unlimited staff, no surprises".

Our co-founder wants to just go per-user pricing. I think we should do something about SMS only. What should we do?
```
