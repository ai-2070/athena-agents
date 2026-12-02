# Application Security Engineer: test tasks

What a user of this agent would type, with the facts it would otherwise look up. Try a change to
`library/athena-agents/engineering/application-security-engineer.md` with `bun scripts/soul-ab.ts application-security-engineer` (see `../README.md`).

## Task 1

````text
We launch Ledgerly (multi-tenant invoicing, Express + Prisma + Postgres, about 40 orgs in beta) in two weeks. We turned on Semgrep and npm audit and got a wall of findings and honestly don't know what's real. Here's the output and the files it complains about. What do we actually fix before launch?

Semgrep (14 findings, summarised):
- javascript.express.security.audit.express-check-csurf-middleware-usage — app.ts:12 (x1)
- javascript.lang.security.audit.sqli.node-postgres-sqli — reports.ts:40 (x1)
- javascript.jsonwebtoken.security.jwt-hardcode.hardcoded-jwt-secret — auth/jwt.ts:7 (x1)
- javascript.express.security.audit.xss.direct-response-write — 8 findings across routes/*.ts (all `res.send(JSON.stringify(...))` with Content-Type application/json)
- generic.secrets.security.detected-generic-secret — tests/fixtures/stripe.json:3 (x1) (value is "sk_test_FAKEFAKEFAKE")
- javascript.express.security.express-open-redirect — routes/auth.ts:55 (x2)

npm audit: 23 vulnerabilities (4 high). The highs: semver ReDoS (via jest), braces ReDoS (via chokidar → nodemon), cross-spawn ReDoS (via eslint), and "pdfkit < 0.15.1: arbitrary file read via crafted image path" (we use pdfkit to render invoice PDFs; users can upload a logo).

app.ts
```ts
app.use(cookieParser());
app.use(express.json());
app.use(cors({ origin: true, credentials: true }));
app.use(session); // reads Authorization: Bearer <jwt>, sets req.user = { id, orgId, role }
```

auth/jwt.ts
```ts
import jwt from 'jsonwebtoken';
const SECRET = process.env.JWT_SECRET || 'ledgerly-dev';
export const sign = (u: User) => jwt.sign({ id: u.id, orgId: u.orgId, role: u.role }, SECRET, { expiresIn: '30d' });
export const verify = (t: string) => jwt.verify(t, SECRET) as Claims;
```

reports.ts
```ts
const SORTABLE = { date: 'issued_at', total: 'total_cents', client: 'client_name' } as const;
router.get('/reports/invoices', requireUser, async (req, res) => {
  const col = SORTABLE[req.query.sort as keyof typeof SORTABLE] ?? 'issued_at';
  const rows = await pool.query(`SELECT * FROM invoices WHERE org_id = $1 ORDER BY ${col} DESC`, [req.user.orgId]);
  res.json(rows.rows);
});
```

routes/invoices.ts
```ts
router.get('/invoices/:id', requireUser, async (req, res) => {
  const inv = await prisma.invoice.findFirst({ where: { id: req.params.id, orgId: req.user.orgId } });
  if (!inv) return res.sendStatus(404);
  res.json(inv);
});

router.get('/invoices/export.csv', requireUser, async (req, res) => {
  const orgId = (req.query.org as string) ?? req.user.orgId;
  const rows = await prisma.invoice.findMany({ where: { orgId } });
  res.type('text/csv').send(toCsv(rows));
});

router.patch('/me', requireUser, async (req, res) => {
  const user = await prisma.user.update({ where: { id: req.user.id }, data: req.body });
  res.json(user);
});
```

routes/auth.ts:55
```ts
res.redirect(req.query.next as string || '/app');
```

The export endpoint was added last month for one customer who has two orgs. Our logs keep 30 days; I don't know if anyone has used ?org=.
````

## Task 2

```text
Before we build it, can you threat-model this feature? Product: Brightdesk, a help desk SaaS (Next.js, Postgres, each customer company is a workspace). New feature, "Assist": when a support ticket comes in by email, an LLM (we call the OpenAI API) reads the ticket and the customer's past tickets, drafts a reply, and can call three tools: look_up_order(order_id) against the workspace's connected Shopify store, issue_refund(order_id, amount) up to $50 without a human, and send_reply(ticket_id, body). Agents can also turn on "auto-send" so replies under a confidence score go out without review. Any internet sender can email a workspace's support address. Workspaces connect Shopify with OAuth and we store the access token in the workspaces table. Keep it to what we need to decide before we write code.
```
