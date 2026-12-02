# Penetration Tester: test tasks

What a user of this agent would type, with the facts it would otherwise look up. Try a change to
`library/athena-agents/engineering/penetration-tester.md` with `bun scripts/soul-ab.ts penetration-tester` (see `../README.md`).

## Task 1

```text
I'm the CTO of Calmly, a small appointment-booking SaaS for therapy practices (about 300 practices, patient names and appointment notes in the DB). A hospital group we're about to sign wants "evidence of a recent penetration test" within four weeks. We can't afford a big firm yet. Can you plan the test with me so we can run it ourselves and you help? What we have:

- app.calmly.example (React SPA) and api.calmly.example (Node/Express REST, JWT in an httpOnly cookie)
- staging.calmly.example — same code, its own database, seeded with fake data
- Roles: practice owner, therapist, receptionist, patient (patients book through a public page per practice, e.g. calmly.example/p/harbor-therapy, and get a magic link by email)
- Hosted on AWS (ECS + RDS), Cloudflare in front of everything, file uploads to S3 (intake forms, PDFs), email through Postmark, payments through Stripe Checkout
- One of our engineers set up a "debug" admin panel at /internal that's behind a hard-coded basic-auth password
- We have no WAF rules beyond Cloudflare's defaults

Who should sign off, what's in and out, and what would you test first?
```

## Task 2

```text
I tested our own shop's API last weekend (Fernhill Goods, I'm the founder and own the company and the servers; I tested production because staging is broken). I'm not a security person. Here are my raw notes. Can you turn them into a report I can give my two developers and our investor who asked about security?

Notes:
1. Logged in as my test account (customer id 8812). GET /api/v2/orders/51207 → 200 with someone else's order: name, shipping address, items, last 4 of card. Tried 51208, 51209 → also other people's orders. Stopped there.
2. POST /api/v2/cart/apply-coupon {"code":"WELCOME10"} — coupon is supposed to be one use per customer. Sent it 5 times at once with a little script → total showed 50% off. Didn't check out.
3. POST /api/v2/auth/reset {"email":"me@fernhill.example"} → response body includes {"ok":true,"debug":{"token":"a81f..."}}. So the reset token comes back in the response??
4. GET /api/v2/products?sort=price' → 500 with a stack trace showing "at PgQuery... /srv/fernhill-api/src/db/products.js:44" and the full SQL: SELECT * FROM products ORDER BY price' LIMIT 50
5. Ran a free scanner (ZAP baseline). It says: Missing Content-Security-Policy (medium), Missing X-Frame-Options (medium), jQuery 1.12.4 vulnerable (medium) — that's on the marketing site, the shop is React — Cookie without SameSite (low), Server header leaks "nginx/1.18.0" (low).
6. /api/v2/admin/users → 403 for my test account. Good I guess.

We've had the orders endpoint like this since we launched in March. About 6,000 customers.
```
