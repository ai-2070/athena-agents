# X Writer: test tasks

What a user of this agent would type, with the facts it would otherwise look up. Try a change to
`library/athena-agents/marketing/x-writer.md` on these with `bun scripts/soul-ab.ts x-writer` (see `../README.md`).

## Task 1

```text
draft a post for my account (@mira_builds) about what i shipped today. i build Ledgerline, a small invoicing app for freelancers. new today: when you send an invoice, the client can pay by bank transfer and the payment reference is filled in for them, so when the money lands ledgerline matches it to the invoice and marks it paid. no more matching bank lines to invoices by hand. 3 of my beta users asked for exactly this. changelog link: ledgerline.app/changelog. i write lowercase, pretty dry, no hashtags.
```

## Task 2

```text
Can you go through my recent mentions and tell me what needs a reply, and draft the replies? I'm @tomasbuilds, I run Kettle, a small uptime-monitoring tool for indie devs. Here they are (pasted from X):

1. @devon_k: @tomasbuilds does kettle support checking endpoints behind basic auth? can't find it in the docs
2. @bytebarn: @tomasbuilds your status page went down for like 10 min yesterday lol, monitoring tool that can't monitor itself
3. @priyanair: @tomasbuilds hey, I was charged twice this month for the pro plan, my email is priya.nair@fastmail.com can you sort it
4. @crypto_gains_4u: @tomasbuilds 🚀🚀 want 10k followers? DM us
5. @lena_writes: @tomasbuilds hi, I'm a reporter at The Register writing about the Cloudflare outage last week, could I ask how it affected Kettle's customers?
6. @mkdev: @tomasbuilds is there a way to check endpoints with basic auth? tried the headers field but it didn't work
7. @sam_ships: @tomasbuilds switched from pingdom to kettle last month, the slack alerts are so much cleaner. nice work

Facts: basic auth IS supported, it's under Advanced > Auth on each check, not the headers field (the docs are out of date). Yesterday's status page blip was real, 9 minutes, our status page host had an outage; monitoring itself kept running and alerts went out. Billing: I'll need to check Stripe.
```
