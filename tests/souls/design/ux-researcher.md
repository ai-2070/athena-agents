# UX Researcher: test tasks

What a user of this agent would type, with the facts it would otherwise look up. Try a change to
`library/athena-agents/design/ux-researcher.md` on these with `bun scripts/soul-ab.ts ux-researcher` (see `../README.md`).

## Task 1

```text
I'm the founder of Chairly, booking software for independent hair salons (1-6 chairs). Last month 1,180 salons signed up for the free trial. 430 added at least one service. 150 got a first online booking from a client. About 60 of those pay after the 14-day trial.

My cofounder thinks the problem is the setup is too long (services, staff, hours, then sharing your booking link). I think salons just don't share the link with clients. We have 3 weeks and basically no budget beyond our time and maybe some gift cards. We can email trial users and we have Mixpanel. What research should we do?
```

## Task 2

```text
Ran 5 remote usability sessions last week on the new "submit an expense" flow in our mobile app (Spendly, expense app for small companies). Task for everyone: "You bought lunch with a client for 64 euros using your own card. Get it paid back." Here are my notes, can you write it up for the team? We meet Thursday to decide what to change before release.

P1 (sales rep, uses app weekly): took photo of receipt fine. Category list - scrolled up and down, picked "Meals" then changed to "Client entertainment", said "no idea which one finance wants". Didn't see the "attendees" field, submitted. Got error "Attendees required for this category" at top of screen, scrolled up, found it. Done in 3:40. Rated easy 6/7.
P2 (office manager, rarely submits expenses): looked for a "+" button, found it bottom right after ~20s. Photo fine. Typed 64 in amount, currency defaulted to USD, didn't notice. Picked "Meals". Submitted. Done 2:10. Didn't notice the USD thing at all. Rated 7/7.
P3 (consultant, heavy traveller): photo fine, said "nice, it read the total". Amount auto-filled 64.00 EUR correct. Picked "Client entertainment", got attendees field, typed client name. Asked "does it go to my manager or to finance?" Couldn't tell. Submitted. 1:50. Rated 6/7. Said she'd want to see status later, looked for a list of past expenses, found it under Profile > History, said "weird place".
P4 (sales rep, new hire, 2 weeks): couldn't find how to start, tapped "Cards" tab first (that's company cards), then found +. Photo blurry, retook. OCR read 6.40. She didn't notice, submitted 6.40 EUR. Category "Meals". 4:30. Rated 5/7. Said "I'm never sure I did it right".
P5 (engineer, rarely expenses): found + fast. Photo fine, OCR correct. Category: hesitated, said "is lunch with a client a meal or entertainment? I'd ask someone". Picked "Client entertainment", attendees field appeared, added. Asked where the money goes, "do I need to add my bank details?" — didn't know. Submitted. 2:20. Rated 6/7.

Analytics from the beta (not these people): 31% of submitted expenses get sent back by finance, most common reason "wrong category" then "missing attendees".
```
