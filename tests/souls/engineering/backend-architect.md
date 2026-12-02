# Backend Architect: test tasks

What a user of this agent would type, with the facts it would otherwise look up. Try a change to
`library/athena-agents/engineering/backend-architect.md` on these with `bun scripts/soul-ab.ts backend-architect` (see `../README.md`).

## Task 1

```text
We run Bean Box, a coffee subscription shop: Django 5 + Postgres 16, Stripe for payments, a web shop and an iOS/Android app (lots of people never update the app). We want to add gift cards and store credit:

- Customers buy a gift card (fixed amounts or custom, in EUR only for now) on the web, paid with Stripe. The recipient gets an email with a code.
- Anyone signed in can redeem a code into their account balance ("store credit").
- At checkout, store credit pays first, and Stripe pays whatever is left. Subscriptions renew monthly via a Celery job and should use credit too.
- When we refund an order that was partly paid with credit, the credit part goes back to the balance and the card part back to the card.
- Support staff sometimes need to give someone credit as a goodwill gesture.

Today orders have an `orders` table with total_cents and a `payments` table with one Stripe PaymentIntent per order. Our API is DRF under /api/v2/, errors look like {"error": {"code": "...", "message": "..."}}.

Can you design the data model and the API for this? We'd like to start building next sprint.
```

## Task 2

```text
Our Rails 7.1 app (Postgres 16, Heroku, migrations run in the release phase) has a users table with about 12 million rows and an index on email, but emails aren't unique case-insensitively. We just found people with two accounts like "Ana.Silva@example.com" and "ana.silva@example.com": a query found 3,412 such groups. Sign-up does User.create!(email: params[:email]) and login does User.find_by(email: params[:email]).

I want to make it impossible to have two accounts with the same email ignoring case, without taking the site down. The site gets sign-ups all day. How do I do this? Please give me the actual migrations and code changes.
```
