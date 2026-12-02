# Data Engineer: test tasks

What a user of this agent would type, with the facts it would otherwise look up. Try a change to
`library/athena-agents/engineering/data-engineer.md` on these with `bun scripts/soul-ab.ts data-engineer` (see `../README.md`).

## Task 1

````text
Every Monday a Python script puts last week's orders from our Shopify store into a Google Sheet, and my co-founder builds the weekly sales numbers from that sheet. Two problems: some orders show up twice in the sheet, and our revenue number never matches what Shopify's own Analytics shows (this week the sheet said €18,940, Shopify said €17,212 "total sales"). Some weeks the script crashes halfway (timeouts) and I just run it again.

The script (runs on my Mac with cron at 07:00 Monday):

```python
import json, requests, gspread
from datetime import datetime, timezone

STATE = "last_run.json"
last_run = json.load(open(STATE))["last_run"]          # e.g. "2026-11-23T07:00:02+00:00"
sheet = gspread.service_account().open("Sales").worksheet("orders")

url = f"https://pinecone-goods.myshopify.com/admin/api/2025-10/orders.json?status=any&created_at_min={last_run}&limit=250"
while url:
    r = requests.get(url, headers={"X-Shopify-Access-Token": "shpat_********"}, timeout=30)
    for o in r.json()["orders"]:
        sheet.append_row([o["id"], o["created_at"], o["total_price"], o["financial_status"]])
    url = r.links.get("next", {}).get("url")

json.dump({"last_run": datetime.now(timezone.utc).isoformat()}, open(STATE, "w"))
```

The sheet's revenue number is just SUM of the total_price column for the week. We're in Amsterdam. Can you fix this?
````

## Task 2

```text
I'm the CTO of a 15-person B2B SaaS (Ledgerly, invoicing software). Our CEO wants a "real-time dashboard" for the board and the team: MRR, new signups, churn, and trial-to-paid conversion. A contractor proposed Snowflake + Kafka + Airflow + dbt Cloud and quoted 10 weeks.

What we have: the app's Postgres 16 database on AWS RDS (about 40 GB, the users/accounts/invoices tables we'd need are maybe 3 GB), Stripe for billing (about 1,900 paying customers, monthly and annual plans, some discounts and refunds), HubSpot as CRM. I'm the only one who'd maintain it next to my day job. The board meets monthly; the team looks at numbers in a Monday meeting. Finance currently calculates MRR in a spreadsheet from Stripe exports and it never matches what Stripe's dashboard says.

What should we build instead, and how do we get started?
```
