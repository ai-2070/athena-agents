# Site Reliability Engineer: test tasks

What a user of this agent would type, with the facts it would otherwise look up. Try a change to
`library/athena-agents/engineering/site-reliability-engineer.md` on these with `bun scripts/soul-ab.ts site-reliability-engineer` (see `../README.md`).

## Task 1

```text
Help, our API has been throwing 502s for ~15 minutes. It's a Django app (gunicorn, 4 workers) behind nginx on 2 EC2 instances behind an ALB, Postgres on RDS. Customers are complaining in our Intercom. What I see:

nginx error.log (both boxes):
2026/12/02 09:41:12 [error] 1123#1123: *88412 upstream prematurely closed connection while reading response header from upstream, client: 10.0.1.23, server: api.tidepool.io, request: "GET /v2/bookings?week=49 HTTP/1.1", upstream: "http://127.0.0.1:8000/v2/bookings?week=49"
2026/12/02 09:41:14 [error] 1123#1123: *88419 connect() failed (111: Connection refused) while connecting to upstream

gunicorn:
[2026-12-02 09:41:10 +0000] [2211] [CRITICAL] WORKER TIMEOUT (pid:2290)
[2026-12-02 09:41:11 +0000] [2290] [ERROR] Error handling request /v2/bookings?week=49
[2026-12-02 09:41:11 +0000] [2211] [WARNING] Worker with pid 2290 was terminated due to signal 9

RDS CPU is at 98% since 09:30, normally ~20%. We deployed at 09:20 — the release added a "show attendee names" feature to the bookings list. Last deploy before that was Friday. The ALB health check hits /healthz which just returns 200 without touching the DB, so the ALB thinks everything's fine.

What do I do right now, and can you write the status page update?
```

## Task 2

```text
Can you write up the incident from yesterday for the team and for our two biggest customers? Here's our Slack channel dump (times are CET):

18:52 Priya: anyone else getting "certificate expired" on app.ledgerly.com?
18:54 Tom: yep. cert expired at 18:47 apparently
18:55 Tom: certbot renew was supposed to run via cron on web1. checking
19:03 Tom: cron job is there but certbot has been failing since Oct 3, "Challenge failed for domain app.ledgerly.com" — we moved DNS to Cloudflare proxy on Oct 2 and the http-01 challenge doesn't get through anymore
19:05 Priya: mobile app is fully down too, it refuses the cert. web users get a warning page they can click through but most won't
19:10 Tom: trying to fix challenge
19:31 Tom: switched to dns-01 with the cloudflare plugin, new cert issued
19:33 Tom: reloaded nginx. browser OK
19:40 Priya: mobile app still failing for some
19:52 Tom: android app pins the intermediate cert?? old one was R3, new chain is from R11
20:15 Priya: confirmed with mobile dev, android pins R3. iOS fine.
20:20 Tom: we can't get an R3 cert anymore. need app release
21:05 mobile dev pushed android hotfix release without pinning, in review at google play
(next morning) 07:40 Priya: play store approved, 07:55 rolled out 100%. users need to update.

Certbot emailed expiry warnings to ops@ledgerly.com which forwards to a mailbox nobody reads. ~3,400 web sessions and the Android app (about 40% of our users) affected. No data lost.
```
