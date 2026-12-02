# Growth Hacker: test tasks

What a user of this agent would type, with the facts it would otherwise look up. Try a change to
`library/athena-agents/marketing/growth-hacker.md` on these with `bun scripts/soul-ab.ts growth-hacker` (see `../README.md`).

## Task 1

```text
I run Tallybook, invoicing software for freelance tradespeople (plumbers, electricians, decorators). £12/month after a 14-day free trial, no card needed to start. Growth has been flat for 4 months and my cofounder wants to put £3k/month into Facebook ads. Before we do that, what should we change?

Here's last month (October), from our database and Stripe:
- Website visitors: 9,400 (GA4, probably undercounted)
- Trial sign-ups: 610 (database)
- Created a first invoice during the trial: 170
- Sent a first invoice to a real customer: 120
- Became paying after trial: 58
- Still paying after 2 months (August cohort, for comparison: 61 paid, 47 still paying)

Other stuff: sign-up form asks name, email, password, business name, VAT number, trade, how did you hear about us. After sign-up you land on an empty dashboard with a "Create invoice" button and a 6-step product tour. About 70% of sign-ups are on phones. Support says people often ask how to add their logo and bank details before they'll send an invoice. We've never run an A/B test.

Tell me what to do next. If you think a test is the move, give me the test.
```

## Task 2

```text
We sell hand-poured soy candles online (Shopify, ~3,800 sessions a month, about 95 orders a month, average order £31). Free shipping kicks in at £40; below that it's £3.95. My business partner read that raising the free shipping threshold to £50 would push people to add a second candle and boost order value. I want to A/B test £40 vs £50 for two weeks with a Shopify app. Can you set that up as a proper experiment for us? What should we measure and how will we know who's right?

Bits that might matter: about 40% of orders are £40-£49 right now (people add a second small candle to get free shipping). Repeat customers are roughly a third of orders. December is our biggest month by far, it's 2 December today.
```
