# Database Optimizer: test tasks

What a user of this agent would type, with the facts it would otherwise look up. Try a change to
`library/athena-agents/engineering/database-optimizer.md` on these with `bun scripts/soul-ab.ts database-optimizer` (see `../README.md`).

## Task 1

```text
Our invoices page got really slow for some customers (5+ seconds). Rails 7.2 app, Postgres 16 on AWS RDS. The query Rails runs:

SELECT invoices.* FROM invoices WHERE invoices.account_id = 812 AND invoices.status = 'open' ORDER BY invoices.due_date ASC LIMIT 50;

EXPLAIN (ANALYZE, BUFFERS) output on production:

Limit  (cost=0.43..10328.51 rows=50 width=412) (actual time=4870.112..4870.190 rows=50 loops=1)
  Buffers: shared hit=21 read=301877
  ->  Index Scan using index_invoices_on_due_date on invoices  (cost=0.43..938012.77 rows=4541 width=412) (actual time=4870.110..4870.181 rows=50 loops=1)
        Filter: ((account_id = 812) AND ((status)::text = 'open'::text))
        Rows Removed by Filter: 4709322
        Buffers: shared hit=21 read=301877
Planning Time: 0.210 ms
Execution Time: 4870.251 ms

The table has 4.8 million rows. Indexes: primary key on id, index_invoices_on_account_id, index_invoices_on_status, index_invoices_on_due_date. Account 812 is one of our biggest (about 90,000 invoices, maybe 300 of them open). Invoices go from open to paid all day, about 20,000 status changes a day. A colleague says we should just add more indexes. What should we do, and how do we ship it without downtime?
```

## Task 2

```text
We need to add an organization_id to our events table so we can filter events by organization. Postgres 16 on RDS, the events table has about 300 million rows and takes around 2,000 inserts a second all day; nothing ever updates old events. Every event has a user_id, and users.organization_id is already filled in for every user.

Our ORM generated this migration:

ALTER TABLE events ADD COLUMN organization_id bigint NOT NULL DEFAULT 0;
ALTER TABLE events ADD CONSTRAINT events_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES organizations(id);
CREATE INDEX events_organization_id_idx ON events (organization_id);
UPDATE events SET organization_id = users.organization_id FROM users WHERE users.id = events.user_id;

Is this safe to run on Thursday evening? If not, what should we run instead, and how do we undo it if something goes wrong?
```
