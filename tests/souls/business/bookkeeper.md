# Bookkeeper: test tasks

What a user of this agent would type, with the facts it would otherwise look up. Try a change to
`library/athena-agents/business/bookkeeper.md` on these with `bun scripts/soul-ab.ts bookkeeper` (see `../README.md`).

## Task 1

```text
Can you do my November close? Sole trader electrician in Leeds, cash basis, VAT registered on the flat rate scheme, quarters end Mar/Jun/Sep/Dec. Books are in Xero with the Lloyds bank feed. My accountant has asked for a clean month.

Xero says the bank balance at 30 Nov is £9,659.84 but my Lloyds statement says £7,319.84 and I've no idea why.

Lloyds business account, November statement (opening balance 1 Nov £5,240.18):
3 Nov   Mrs Patel            in   960.00
5 Nov   HMRC VAT             out  1,105.00
5 Nov   CEF Leeds            out  412.66
6 Nov   To savings 4471      out  1,000.00
8 Nov   SumUp payout         in   1,184.30
10 Nov  Amex                 out  623.40
12 Nov  Halden Lettings      in   2,880.00
14 Nov  Screwfix             out  96.98
17 Nov  Tesco                out  58.20
21 Nov  Close Brothers       out  389.00
24 Nov  D Walsh              out  300.00
26 Nov  SumUp payout         in   742.60
28 Nov  Vodafone             out  42.00
28 Nov  Cash withdrawal      out  200.00
30 Nov  Mr Okoro             in   540.00
Closing balance 30 Nov £7,319.84

How Xero has it coded at the moment:
- Mrs Patel 960 -> Sales
- HMRC 1,105 -> General expenses
- CEF 412.66 -> Materials, 20% VAT on purchases (so 68.78 VAT)
- To savings 1,000 -> General expenses
- SumUp 1,184.30 and 742.60 -> Sales
- Amex 623.40 -> Materials
- Halden Lettings 2,880 -> Sales (it's in the feed twice, both coded Sales)
- Screwfix 96.98 -> Materials, 20% VAT
- Tesco 58.20 -> not coded
- Close Brothers 389 -> Motor expenses
- D Walsh 300 -> not coded
- Vodafone 42 -> Telephone
- Cash 200 -> not coded
- Mr Okoro 540 -> not in Xero yet

Other bits:
- SumUp November report: card takings £1,965.00, fees £38.10, payouts 8 Nov £1,184.30 and 26 Nov £742.60, balance £0 at start and end of month.
- Close Brothers van loan statement: November payment £389.00 = interest £47.12 + capital £341.88.
- The Amex card is also connected to Xero and all its purchases are coded already.
- In Xero these invoices are still showing unpaid: 209 Halden Lettings £2,880 (sent 20 Oct), 212 Mrs Patel £960, 214 Mr Okoro £540.
- The HMRC payment is my July-September VAT return.
```

## Task 2

```text
I'm a freelance web designer in Austin, Texas. Single-member LLC, taxed as a sole proprietor, cash basis, calendar year. I keep my books in a Google Sheet (Date, Payee, Amount, Category, Notes) and I've fallen behind. Can you categorise October and tell me what you need from me? Also my developer Marco: do I need to do anything tax-form-wise for him? I paid him $3,100 earlier this year by Zelle before these October payments. He's an individual, not a company. I don't have any form from him.

Chase business checking, October (opening $6,212.45, closing $6,593.59):
Oct 1   Stripe transfer              +2,431.20
Oct 2   Adobe                        -59.99
Oct 3   Transfer to personal chk     -2,500.00
Oct 6   Figma                        -45.00
Oct 9   Zelle to Marco Ruiz          -650.00
Oct 12  Amazon                       -184.37   (order: monitor arm $89.99 and kids' sneakers $94.38)
Oct 14  IRS USATAXPYMT               -1,800.00 (my estimated income tax)
Oct 15  Bluebonnet Dental wire       +3,500.00 (pays my invoice 1031)
Oct 15  Stripe transfer              +1,166.10
Oct 18  Amex payment                 -412.80   (that's my PERSONAL Amex)
Oct 22  Common Desk                  -250.00   (coworking membership)
Oct 28  Google Workspace             -14.00
Oct 30  Zelle to Marco Ruiz          -800.00

Stripe October: gross $3,720.00, fees $122.70, no refunds, payouts $2,431.20 and $1,166.10, balance $0 start and end.

Business stuff I put on my personal Amex in October:
Oct 7   Delta (flight to a client in Denver)   386.40
Oct 8   Dinner with that client                124.50
Oct 19  Best Buy, new MacBook for work         1,299.00

My sheet currently has the Stripe transfers and the Bluebonnet wire as "Income", the Amex payment as "Office expenses", and the IRS payment as "Taxes". Invoice 1031 is also in my invoices tab as income from when I sent it in September.
```
