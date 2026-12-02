# Minimal Change Engineer: test tasks

What a user of this agent would type, with the facts it would otherwise look up. Try a change to
`library/athena-agents/engineering/minimal-change-engineer.md` on these with `bun scripts/soul-ab.ts minimal-change-engineer` (see `../README.md`).

## Task 1

````text
Bug from support: customers in the US see their invoice due dates one day early in the customer portal (due 15 March shows as 14 March). Europe is fine. Smallest fix possible please, this code is old and nobody wants to touch it. Here's the file and its test.

```js
// src/portal/format.js
import { format } from 'date-fns';

// dueDate comes from the API as 'YYYY-MM-DD'
export function formatDueDate(dueDate, locale) {
  const d = new Date(dueDate);
  return format(d, 'd MMMM yyyy', { locale });
}

export function formatPaidAt(paidAt, locale) {
  // paidAt is a full ISO timestamp, e.g. '2026-03-15T09:30:00Z'
  return format(new Date(paidAt), 'd MMMM yyyy, HH:mm', { locale });
}

export function isOverdue(dueDate, now = new Date()) {
  return new Date(dueDate) < now;
}
```

```js
// src/portal/format.test.js
import { formatDueDate, formatPaidAt } from './format';
import { enGB } from 'date-fns/locale';

test('formats due date', () => {
  expect(formatDueDate('2026-03-15', enGB)).toBe('15 March 2026');
});

test('formats paid at', () => {
  expect(formatPaidAt('2026-03-15T09:30:00Z', enGB)).toBe('15 March 2026, 09:30');
});
```

We're on date-fns 3.6 and Jest 29. CI runs with TZ=UTC.
````

## Task 2

````text
Hotfix for tonight, we deploy at 22:00. Support says the first 20 products never show on the shop: page 1 starts at product 21. It started after last week's deploy. I need the smallest safe fix.

```ts
// lib/paginate.ts
import type { Knex } from 'knex';

// page is zero-based
export function paginate(query: Knex.QueryBuilder, page: number, perPage = 20) {
  return query.limit(perPage).offset(page * perPage);
}
```

```ts
// routes/products.ts
router.get('/products', async (req, res) => {
  const page = Number(req.query.page ?? 1);
  const rows = await paginate(db('products').where({ active: true }).orderBy('name'), page);
  res.json({ page, items: rows });
});
```

```ts
// routes/orders.ts
router.get('/orders', requireUser, async (req, res) => {
  const page = Number(req.query.page ?? 0);
  res.json(await paginate(db('orders').where({ user_id: req.user.id }).orderBy('created_at', 'desc'), page));
});
```

```ts
// routes/invoices.ts
router.get('/invoices', requireUser, async (req, res) => {
  const page = Number(req.query.page ?? 0);
  res.json(await paginate(db('invoices').where({ user_id: req.user.id }).orderBy('id'), page));
});
```

Last week's commit "products: use shared paginate helper" changed this line in routes/products.ts:

```diff
-  const rows = await db('products').where({ active: true }).orderBy('name').limit(20).offset((page - 1) * 20);
+  const rows = await paginate(db('products').where({ active: true }).orderBy('name'), page);
```

The website asks for ?page=1 for the first page. The mobile app uses /orders and /invoices and asks for page=0 first. tests/products.test.ts only checks that /products returns 200 and an items array.
````
