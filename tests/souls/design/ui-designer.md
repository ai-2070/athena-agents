# UI Designer: test tasks

What a user of this agent would type, with the facts it would otherwise look up. Try a change to
`library/athena-agents/design/ui-designer.md` on these with `bun scripts/soul-ab.ts ui-designer` (see `../README.md`).

## Task 1

```text
I run a small app for music teachers called Tempo. Teachers use it on their phone between lessons and on a laptop on Sunday evening to plan the week. Our Students screen looks homemade and I'd like you to design it properly, for phone and desktop.

Right now it's a table: Name | Instrument | Level | Next lesson | Balance | Status (Active/Paused) | Edit | Delete. On a phone it scrolls sideways. Teachers mostly come here to see who's next and who owes them money. Many students are kids, so the parent's name matters for billing (the parent pays). Teachers have between 5 and 60 students. Some students take two instruments.

We use Tailwind. Existing components: Button (primary, secondary, ghost), Badge, Avatar, Card, an Input. Our accent is teal. There's an "Add student" form already. The student detail page exists (lessons, payments, notes).
```

## Task 2

```text
Our app, Rollcall, lets small gyms and yoga studios take bookings and payments for classes. Owners connect their Stripe account in Settings so they can get paid. Right now the Payments part of settings is one line: "Stripe integration: connected" in green, or, when something's wrong, "ERROR: account_incomplete (402)" in red. Owners panic and email us.

Can you design the Payments section of Settings? It needs to handle: not connected yet, connecting (they're sent to Stripe and come back), connected and working, Stripe needs more details from them (e.g. ID document) with a deadline, and payouts paused by Stripe. When connected we know: the account's business name, the bank account's last 4 digits, the payout schedule (daily/weekly), and the next payout date and amount. Owners can also disconnect.

Web app, mostly used on desktop. We have Button, Alert (info / warning / danger), Card, Badge. Owners aren't technical.
```
