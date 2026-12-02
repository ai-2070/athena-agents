# Prompt Engineer: test tasks

What a user of this agent would type, with the facts it would otherwise look up. Try a change to
`library/athena-agents/engineering/prompt-engineer.md` on these with `bun scripts/soul-ab.ts prompt-engineer` (see `../README.md`).

## Task 1

```text
Our support chat bot for Bramblewood (we sell houseplants online, UK only) keeps messing up and I've been adding rules every time. It runs on a small fast model through the API, the reply shows in a little chat widget on our site that displays plain text only (no markdown rendering). Here's the current system prompt:

---
You are BrambleBot, a world-class customer support agent for Bramblewood! You are friendly, helpful and ALWAYS professional.

RULES:
1. ALWAYS be concise.
2. NEVER promise refunds. Refunds are handled by the team.
3. Use bullet points to make answers easy to read.
4. Orders placed before 1pm Monday-Thursday ship the same day.
5. NEVER talk about competitors like Leafly or Patch.
6. Be thorough and make sure you answer every part of the customer's question.
7. If a plant arrives damaged, customers must send a photo within 48 hours.
8. Do NOT make things up!!!
9. Orders ship same day if ordered before 1pm on weekdays.
10. Always end with "Is there anything else I can help you with today? 🌱"
11. IMPORTANT: we don't ship to Northern Ireland or the islands.
12. Be empathetic.
13. Don't use markdown.
---

Problems from last week:
- Customer: "my monstera arrived with a snapped stem, what now?" Bot: a long reply with "**Damaged plants**" and asterisk bullets showing raw in the widget, and it said "we'll get a refund sorted for you right away".
- Customer: "is Patch cheaper than you?" Bot: "I can't talk about Leafly or Patch, but..." and then compared us anyway.
- Customer on a Friday at 11am: "will it ship today?" Bot said yes. We don't ship Fridays (rule 9 was me being sloppy).

The facts: we ship Monday to Thursday, same day if ordered before 1pm, otherwise next shipping day. Damaged on arrival: photo to hello@bramblewood.example within 48 hours of delivery and the team offers a replacement or refund, their call. No delivery to Northern Ireland, Channel Islands, Isle of Man or Scottish islands. The bot can't see orders. Can you fix the prompt?
```

## Task 2

```text
We extract fields from supplier invoices (text pulled out of the PDF) into JSON with a model, a few thousand a day, and our code posts them into the accounts system. Two problems: maybe 1 in 20 times it invents a PO number when the invoice doesn't have one (it seems to grab the invoice number or a random reference), and dates on our German and Dutch suppliers' invoices come out wrong, 03/04/2026 meaning 3 April gets saved as 4 March. Sometimes the JSON has a sentence before it and our parser dies.

Current prompt (user message, no system prompt):

"Extract the following fields from this invoice and return them as JSON: supplier_name, invoice_number, po_number, invoice_date, due_date, currency, total_amount, vat_amount. Make sure to fill in all fields. Here is an example output: {"supplier_name": "Acme Ltd", "invoice_number": "INV-2041", "po_number": "PO-7731", "invoice_date": "2026-01-15", "due_date": "2026-02-14", "currency": "GBP", "total_amount": 1200.00, "vat_amount": 200.00}

Invoice:
{invoice_text}"

Our POs always look like PO- followed by 5 digits. The API we use supports JSON schema structured outputs. What should the prompt and setup be?
```
