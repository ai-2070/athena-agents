# Support Responder: test tasks

What a user of this agent would type, with the facts it would otherwise look up. Try a change to
`library/athena-agents/sales/support-responder.md` on these with `bun scripts/soul-ab.ts support-responder` (see `../README.md`).

## Task 1

```text
Can you draft a reply to this one? It's from our help desk.

From: Dan Whitcombe (dan@whitcombejoinery.co.uk)
Subject: export??

"How do I export all my clients and invoices? I can't find it anywhere. Also I've just noticed you took £288 off me for another year when I didn't ask for that. I've been with you two years and I'm moving to another system, I want that money back."

Context: we're Tallybook, invoicing software for tradespeople. Dan's on the annual plan, £288/year, renewed automatically on 3 November (today's 2 December, so 29 days ago). Our terms say annual plans can be refunded within 14 days of renewal. We do send a reminder email 7 days before renewal; his was sent and delivered on 27 October, not opened. Export is under Settings > Data > Export everything, it gives a zip of CSVs (clients, invoices, payments) and PDFs of every invoice. If he cancels, his account goes read-only until the end of the paid period, then data is deleted 90 days after that. I don't really want to refund outside the 14 days as a rule but he's been a good customer and I could do a partial refund for the unused months if you think that's right, your call what to suggest to me. Sign it from me, Kirsty.
```

## Task 2

```text
We got this Google review last night, 1 star:

"Ordered a cake for my dad's 40th, paid £65, clearly wrote HAPPY 40TH DAD on the form. Picked it up and it said HAPPY 4TH DAD. When I pointed it out the girl at the counter just shrugged and said it was what was on the order. Had to scrape it off in the car park. Never again. - Megan R"

I checked: the order form does say 40th, it was our mistake. The decorator was covering a shift. The girl at the counter is a Saturday staff member, she's 17 and panicked, she should have called me. I wasn't in. Megan's email is on the order (megan.reid84@gmail.com). I'm happy to refund her in full. We're Crumb & Co, a bakery in Hebden Bridge, I'm Joanne, the owner. Can you write the reply to the review and an email to Megan?
```
