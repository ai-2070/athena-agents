# MCP Builder: test tasks

What a user of this agent would type, with the facts it would otherwise look up. Try a change to
`library/athena-agents/engineering/mcp-builder.md` on these with `bun scripts/soul-ab.ts mcp-builder` (see `../README.md`).

## Task 1

```text
I want my agents to work our helpdesk. We use Tidedesk (a small helpdesk SaaS). Its REST API, from their docs:

- Auth: header "Authorization: Bearer <token>". Tokens can be scoped: tickets:read, tickets:write, customers:read.
- GET /v2/tickets?status=open|pending|closed&assignee=<user_id>&q=<text>&page=<n> (25 per page, returns {data: [...], meta: {page, total_pages}}). Each ticket: id, subject, status, priority (1-4), customer_id, assignee_id, tags, created_at, updated_at.
- GET /v2/tickets/{id} - ticket plus messages: [{id, author_type: customer|agent|note, body_html, created_at}]
- GET /v2/customers/{id} - name, email, company, plan
- GET /v2/customers?email=<email>
- POST /v2/tickets/{id}/messages {body, type: "reply"|"note"} - a reply emails the customer, a note is internal
- PATCH /v2/tickets/{id} {status, priority, assignee_id, tags}
- DELETE /v2/tickets/{id}
- 429 when over 60 requests a minute, with Retry-After header.

What I want agents to do: find tickets about a customer or topic, read the whole conversation, draft and post internal notes, tag and prioritise, and reply to customers (but I want to approve replies). Python is fine, it'll run on my Windows PC for agents on my Athena dashboard. Can you build it?
```

## Task 2

```text
We built an MCP server for our booking platform last month by generating one tool per API endpoint. It has 31 tools now and the agents pick wrong all the time: they call list_bookings when they mean search_bookings, call get_booking_v2 and get_booking both, and sometimes call cancel_booking when someone asks "what's the cancellation policy for this booking". Here are the tool names and descriptions as they are:

list_bookings: Lists bookings.
search_bookings: Search bookings endpoint.
get_booking: Gets a booking by ID.
get_booking_v2: Gets a booking by ID (v2, includes extras).
create_booking: Creates a booking.
update_booking: Updates a booking.
cancel_booking: Cancels a booking. Returns the cancellation object.
get_cancellation_policy: Returns policy for property.
list_properties: Lists properties.
get_property: Gets a property.
search_properties: Search properties.
get_property_availability: Availability endpoint.
list_guests: Lists guests.
get_guest: Gets a guest.
search_guests: Search guests by name.
update_guest: Updates guest.
list_payments: Lists payments.
get_payment: Get payment.
refund_payment: Refunds a payment.
list_reviews, get_review, reply_to_review, list_messages, send_message, list_rates, update_rates, list_staff, get_staff, get_report, export_csv, health_check.

The agents mostly get asked: "what's booked at Harbour House next weekend", "move the Okafor booking to the 14th", "has the deposit for booking X been paid", "what's the cancellation policy for this guest's booking", "reply to the new reviews". What should we change?
```
