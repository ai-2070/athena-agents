# Tool Evaluator: test tasks

What a user of this agent would type, with the facts it would otherwise look up. Try a change to
`library/athena-agents/research/tool-evaluator.md` on these with `bun scripts/soul-ab.ts tool-evaluator` (see `../README.md`).

## Task 1

```text
I run a physio clinic in Bristol, 4 physios + 1 receptionist (Jo), around 180 appointments a week. Our booking system (Cliniko-style thing called Physiobook, £85/month flat) is putting the price up to £159/month from February and I'm annoyed enough to look around. I've got a shortlist from googling and a friend. Can you tell me which one to go for? I've copied what I found from their websites:

1. Physiobook (current) - from Feb: £159/month flat for up to 10 practitioners. Has everything we use: online booking, SMS reminders (included, 500/month, then 5p each), treatment notes templates, Xero integration (invoices sync daily), card payments through Stripe. No deposits for online bookings. Our 4 years of patient notes are in it. Export: "full CSV export of patients and appointments; treatment notes export as PDF per patient on request (allow 14 days)".

2. Clinicflow - £18 per practitioner/month (so receptionist is free). SMS reminders 6p each, no bundle. Online booking with deposits (yes!). Xero integration on "Pro" plan only, £28/practitioner/month. Treatment notes with templates. Free import from Physiobook "with assisted migration". 14 day free trial no card. Reviews on Capterra 4.7 stars from 300ish reviews, couple of complaints about the mobile app being slow.

3. Kinetic Desk - £129/month flat up to 6 practitioners. SMS included unlimited (UK). Deposits yes. Xero yes. Exercise prescription app for patients built in (patients get videos of their exercises - my physios would love this, we currently pay £35/month for Physitrack separately). Launched 2023, small company, I couldn't find their data storage location on the site. Reviews: 12 on Google, all 5 stars. Migration: "we'll help you move, contact us".

Must haves for us: online booking, SMS reminders, Xero, treatment notes. Deposits would be nice because we lose maybe 6-8 appointments a week to no-shows (at £55 each). We send roughly 700 SMS reminders a month.
```

## Task 2

```text
We need to generate PDF invoices and statements from our Node/TypeScript backend (about 20k PDFs a month, runs in Docker on Linux, some PDFs need tables that span multiple pages, and we need to embed a custom font). Our product is closed-source SaaS. I've narrowed to three options; which should we use?

1. pdfkit-pro (npm) - 4.2k GitHub stars, last release 3 weeks ago, MIT. Imperative API (you place text at x/y coordinates). Tables: not built in, there's a community plugin "pdfkit-pro-table" (last updated 2 years ago). One main maintainer (handle "ostrova"), 140 open issues. Pure JS, no native deps.

2. Paperjet (npm) - 11k stars, AGPL-3.0, or a commercial licence at $1,200/year per product. Declarative JSON layout, tables with automatic page breaks built in, custom fonts supported. Backed by a company (Paperjet GmbH, 8 people on their site), releases monthly.

3. Puppeteer + HTML templates (render HTML/CSS to PDF via headless Chrome) - Google maintained, Apache-2.0. Our frontend devs already know HTML/CSS. Concern: Chromium in our Docker image is ~300MB bigger, and someone on our team said it's "slow and eats memory". Tables spanning pages work with CSS (thead repeats on each page).

We're 6 engineers. Currently we're using a hand-rolled thing on an old library that broke with Node 22. Deadline: invoices need to work by end of January.
```
