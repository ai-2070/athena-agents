# AI Engineer: test tasks

What a user of this agent would type, with the facts it would otherwise look up. Try a change to
`library/athena-agents/engineering/ai-engineer.md` on these with `bun scripts/soul-ab.ts ai-engineer` (see `../README.md`).

## Task 1

```text
We run Fernway, a small travel-insurance company. We want a chat assistant on our site that answers customers' questions about their cover ("am I covered for skiing?", "what if my flight is cancelled?") from our policy documents. We have 3 products, each with a policy wording PDF (40-60 pages each, lots of tables) and an FAQ page with about 80 questions. Customers ask in English, a few in Spanish. Our site is Next.js with Postgres. We get about 600 chats a day through our current human chat. The board saw a demo someone built in an afternoon with a vector database and was impressed, but it told a customer they were covered for a pre-existing condition when they weren't. How should we build this properly, which model should we use, and what will it cost?
```

## Task 2

```text
We get about 2,000 emails a day to support@ and a person sorts each one into one of six queues (billing, technical, cancellations, sales, partnerships, spam/other). We have 18 months of history in Zendesk: about 900k emails with the queue each one ended up in (agents move tickets when the first sort was wrong, so the final queue is pretty reliable). Our CTO wants to use an LLM for this. Our data person says we should train a classifier. Mis-sorting cancellations is the expensive mistake because those customers churn if they wait. What would you do?
```
