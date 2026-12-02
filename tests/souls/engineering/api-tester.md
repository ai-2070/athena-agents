# API Tester: test tasks

What a user of this agent would type, with the facts it would otherwise look up. Try a change to
`library/athena-agents/engineering/api-tester.md` on these with `bun scripts/soul-ab.ts api-tester` (see `../README.md`).

## Task 1

```text
Can you test our new endpoints before we ship them Friday? FastAPI + SQLAlchemy, multi-tenant (each company has its own invoices). Here's the code:

@router.get("/v1/invoices/{invoice_id}")
def get_invoice(invoice_id: int, user: User = Depends(current_user), db: Session = Depends(get_db)):
    inv = db.get(Invoice, invoice_id)
    if not inv:
        raise HTTPException(404, "Not found")
    return inv

@router.patch("/v1/invoices/{invoice_id}")
def update_invoice(invoice_id: int, body: InvoiceUpdate, user: User = Depends(current_user), db: Session = Depends(get_db)):
    inv = db.query(Invoice).filter(Invoice.id == invoice_id, Invoice.company_id == user.company_id).first()
    if not inv:
        raise HTTPException(404, "Not found")
    for k, v in body.dict().items():
        setattr(inv, k, v)
    db.commit()
    return inv

@router.post("/v1/invoices/{invoice_id}/pay")
def pay_invoice(invoice_id: int, user: User = Depends(current_user), db: Session = Depends(get_db)):
    inv = db.query(Invoice).filter(Invoice.id == invoice_id, Invoice.company_id == user.company_id).first()
    if inv.status == "paid":
        raise HTTPException(409, "Already paid")
    stripe.PaymentIntent.create(amount=inv.amount_cents, currency=inv.currency, customer=inv.stripe_customer_id, confirm=True, payment_method=inv.default_pm)
    inv.status = "paid"
    db.commit()
    return {"ok": True}

class InvoiceUpdate(BaseModel):
    due_date: Optional[date] = None
    notes: Optional[str] = None
    amount_cents: Optional[int] = None

Invoice model has id, company_id, amount_cents, currency, status ("draft"|"sent"|"paid"), due_date, notes, stripe_customer_id, default_pm. Users have role "admin" or "member"; members should only be able to read, not change or pay. We have pytest with a TestClient fixture and a factory for users/companies/invoices.
```

## Task 2

```text
We're integrating with a shipping vendor's API (Parcelbay) and things are weird. Their docs say GET /v3/shipments is paginated with ?page=N&per_page=50, sorted by created_at desc, and returns {"data": [...], "meta": {"total": N}}. Errors are "standard HTTP status codes". Here's what I got in their sandbox:

$ curl -s "https://sandbox.parcelbay.com/v3/shipments?page=1&per_page=50" -H "X-Api-Key: $KEY" | jq '.meta.total, (.data|length)'
212
50
(pages 2,3,4 also 50 each, page 5 = 12, total across pages = 212 rows, but only 197 unique ids. 15 ids show up on two pages)

$ curl -s -i "https://sandbox.parcelbay.com/v3/shipments?page=1&per_page=500" -H "X-Api-Key: $KEY"
HTTP/2 200
{"data": [], "meta": {"total": 212}}

$ curl -s -i "https://sandbox.parcelbay.com/v3/shipments/shp_doesnotexist" -H "X-Api-Key: $KEY"
HTTP/2 200
{"error": {"code": "not_found", "message": "Shipment not found"}}

$ curl -s -i -X POST "https://sandbox.parcelbay.com/v3/shipments" -H "X-Api-Key: $KEY" -H "Content-Type: application/json" -d '{"to_postcode":"SW1A 1AA","weight_g":1200}'
HTTP/2 201
{"data": {"id": "shp_8fK2", ...}}
(ran it twice by accident because of a timeout on our side -> two shipments, two labels billed)

Many shipments in the sandbox have the exact same created_at because they were bulk-created. What's going on, what do we need to handle on our side, and what should I send their support?
```
