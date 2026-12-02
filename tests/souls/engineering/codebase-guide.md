# Codebase Guide: test tasks

What a user of this agent would type, with the facts it would otherwise look up. Try a change to
`library/athena-agents/engineering/codebase-guide.md` on these with `bun scripts/soul-ab.ts codebase-guide` (see `../README.md`).

## Task 1

```text
I just joined and my first ticket is "invoice emails should show the customer's PO number". I don't know this codebase at all. Where do I change it, and how does an invoice email actually get sent? Here's what I've gathered:

package.json scripts:
  "dev": "concurrently \"node server/index.js\" \"node server/worker.js\"",
  "test": "jest"
Procfile:
  web: node server/index.js
  worker: node server/worker.js

server/index.js:
  const app = express();
  app.use('/api', require('./routes'));
  require('./events/listeners');      // registers event handlers
  app.listen(process.env.PORT);

server/routes/invoices.js:
  router.post('/:id/finalize', requireRole('billing'), async (req, res) => {
    const invoice = await Invoice.finalize(req.params.id);
    bus.emit('invoice.finalized', { invoiceId: invoice.id });
    res.json(invoice);
  });

server/events/listeners.js:
  bus.on('invoice.finalized', async ({ invoiceId }) => {
    await queue.add('send-invoice-email', { invoiceId });
  });

server/worker.js:
  const handlers = require('./jobs');
  queue.process('*', (job) => handlers[job.name](job.data));

server/jobs/index.js:
  module.exports = {
    'send-invoice-email': require('./sendInvoiceEmail'),
    'nightly-reminders': require('./reminders'),
  };

server/jobs/sendInvoiceEmail.js:
  module.exports = async ({ invoiceId }) => {
    const invoice = await Invoice.findById(invoiceId, { include: ['customer', 'lines'] });
    const html = renderTemplate('invoice', { invoice });
    await mailer.send({ to: invoice.customer.billingEmail, subject: `Invoice ${invoice.number}`, html });
  };

server/jobs/reminders.js (runs nightly):
  const { buildInvoiceEmail } = require('../lib/invoiceEmail');
  ...
  for (const invoice of overdue) {
    await mailer.send(buildInvoiceEmail(invoice, { reminder: true }));
  }

server/lib/invoiceEmail.js:
  function buildInvoiceEmail(invoice, opts = {}) {
    const html = `<h1>Invoice ${invoice.number}</h1>` + invoice.lines.map(lineHtml).join('') + ...
    return { to: invoice.customer.billingEmail, subject: (opts.reminder ? 'Reminder: ' : '') + `Invoice ${invoice.number}`, html };
  }

templates/invoice.hbs exists (Handlebars). templates/ also has invoice_old.hbs.

server/models/invoice.js has fields: number, customerId, lines, total, dueDate, status, poNumber (added in migration 20260814_add_po_number.js).

git log --oneline -3 -- server/lib/invoiceEmail.js:
  a91c2e0 reminders: quick fix for missing template in worker
  ...
git log --oneline -3 -- templates/invoice.hbs:
  77d0b1f invoice template: new layout
```

## Task 2

```text
I run a small dog-grooming booking business. Last year I paid a freelancer and then used AI tools to build our booking app. The freelancer has moved on, and I'm about to hire a developer to keep it going. Before I do, I want to understand what I actually have and whether it's in decent shape. I'm not technical. My nephew pulled this together for me:

README.md says: "PawBook — Next.js booking app. Payments via Stripe (live). Auth via Clerk. Run with npm run dev. Fully tested."

Folder list (top level): app/, components/, lib/, pages/, prisma/, scripts/, tests/, package.json, README.md, AGENTS.md, .cursorrules

package.json dependencies include: next 14.2, @clerk/nextjs, next-auth, stripe, prisma, @prisma/client

tests/ contains one file, tests/example.test.ts:
  test('adds numbers', () => { expect(1 + 1).toBe(2) })

lib/payments.ts:
  export async function chargeDeposit(bookingId: string, amountCents: number) {
    // TODO: hook up Stripe
    return { ok: true, id: 'test_' + bookingId }
  }

app/api/bookings/route.ts calls chargeDeposit() when a booking is made.

pages/api/checkout.ts creates a real Stripe Checkout session with process.env.STRIPE_SECRET_KEY and is used by pages/book.tsx.
app/book/page.tsx also exists and calls app/api/bookings.

lib/auth.ts uses next-auth with a Google login. middleware.ts uses Clerk's clerkMiddleware().

.cursorrules says "Always use the pages router." AGENTS.md says "Use the app router for all new code."

The nav menu "Book now" button links to /book.

prisma/schema.prisma models: Customer, Dog, Groomer, Booking (with depositPaid Boolean), Service.

git log: 214 commits; the last 60 all touch app/ only, messages like "update", "fix", "wip".

What do I have, what's wrong with it, and what should I tell the developer I hire?
```
