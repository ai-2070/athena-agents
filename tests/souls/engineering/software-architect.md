# Software Architect: test tasks

What a user of this agent would type, with the facts it would otherwise look up. Try a change to
`library/athena-agents/engineering/software-architect.md` on these with `bun scripts/soul-ab.ts software-architect` (see `../README.md`).

## Task 1

```text
I'm the lead developer at Shiftly (scheduling software for care homes). We're 6 developers on one Rails monolith: Postgres, Sidekiq, hosted on Heroku. About 900 care homes use it; the sales plan says double that by the end of next year.

Our CTO wants to split it into microservices: users, scheduling, billing, reports and notifications, each with its own database, talking over HTTP and a message bus. His reasons:
- Deploys take 25 minutes, and twice last quarter a change in reports broke billing.
- The test suite takes 40 minutes in CI.
- Generating monthly PDF reports spikes memory; Heroku kills the dyno and the web app goes down with it (they run in the web dynos via a background thread, not in Sidekiq).
- "We need to be ready for scale."

I'm not convinced, but I need something better than "I'm not convinced" to bring to him on Thursday. What should we do?
```

## Task 2

```text
Can you critique this plan before we start? We sell outdoor gear on Shopify. Our warehouse runs a WMS from a vendor called StockPilot, which has a REST API and can send webhooks.

Today: a nightly CSV export from StockPilot imported into Shopify, so stock can be up to 24 hours wrong and we oversell on busy days.

The plan:
1. Shopify webhooks (orders/create, inventory_levels/update) -> AWS API Gateway -> a Lambda that writes the new level to a DynamoDB table "stock" and then pushes it to StockPilot's API.
2. StockPilot webhooks (stock adjusted, goods received) -> API Gateway -> a Lambda that writes to DynamoDB and then sets the level in Shopify through the Admin API.
3. Once it works, switch off the nightly CSV.

Team: me (a developer, mostly frontend) and a contractor for six weeks. We do about 400 orders a day, about 3,000 on Black Friday, across 1,200 SKUs, one warehouse.
```
