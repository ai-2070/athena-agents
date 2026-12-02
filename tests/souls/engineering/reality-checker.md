# Reality Checker: test tasks

What a user of this agent would type, with the facts it would otherwise look up. Try a change to
`library/athena-agents/engineering/reality-checker.md` on these with `bun scripts/soul-ab.ts reality-checker` (see `../README.md`).

## Task 1

```text
A customer (Kestrel Freight, in Auckland) reported that password reset links say "expired" the moment they click them. I gave it to our coding agent and it just reported back. Can I email the customer and tell them it's fixed?

Agent's report:
"Fixed! The reset token expiry was compared against local time instead of UTC. I changed the check to use UTC, added a regression test, and all tests pass. Pushed and ready to go."

The original ticket: "Every reset link I get says expired straight away. Tried three times this morning. — Mere, Kestrel Freight"

The diff:
--- a/app/auth/reset.py
+++ b/app/auth/reset.py
@@ def verify_reset_token(token):
     record = ResetToken.query.filter_by(token=token).first()
     if record is None:
         return None
-    if record.expires_at < datetime.now():
+    if record.expires_at < datetime.utcnow():
         return None
     return record.user

--- /dev/null
+++ b/tests/test_reset_tz.py
+from freezegun import freeze_time
+
+@freeze_time("2026-11-30 10:00:00")
+def test_token_valid_within_hour(client, user):
+    token = create_reset_token(user)
+    assert verify_reset_token(token.token) == user

For context, app/auth/tokens.py (unchanged):
def create_reset_token(user):
    record = ResetToken(user=user, token=secrets.token_urlsafe(32),
                        expires_at=datetime.now() + timedelta(hours=1))
    db.session.add(record); db.session.commit()
    return record

Test output the agent pasted:
============ 41 passed, 3 skipped in 6.20s ============
SKIPPED [3] tests/test_reset_email.py: requires SMTP_HOST

git status from the agent's session:
On branch fix/reset-utc
Your branch is ahead of 'origin/fix/reset-utc' by 1 commit.
nothing to commit, working tree clean

Our production servers run with TZ=Pacific/Auckland (we're a NZ company).
```

## Task 2

```text
Our contractor says the CSV export changes are done and wants the invoice paid today. The ticket asked for three things:
1. Add a "VAT" column after "Net".
2. Product names with commas or quotes must not break the columns (Excel was splitting them).
3. Exports of big date ranges (our biggest month is about 60,000 orders) shouldn't time out any more.

Their message: "All three done and tested. Sample attached. Big exports now stream so no more timeouts."

The diff (export/views.py):
-def export_orders(request):
-    rows = []
-    for o in Order.objects.filter(created__range=(start, end)):
-        rows.append(f"{o.id},{o.product_name},{o.net},{o.total}")
-    return HttpResponse("id,product,net,total\n" + "\n".join(rows), content_type="text/csv")
+class Echo:
+    def write(self, value):
+        return value
+
+def export_orders(request):
+    writer = csv.writer(Echo())
+    def rows():
+        yield writer.writerow(["id", "product", "net", "vat", "total"])
+        for o in Order.objects.filter(created__range=(start, end)).iterator(chunk_size=2000):
+            yield writer.writerow([o.id, o.product_name, o.net, o.vat, o.total])
+    return StreamingHttpResponse(rows(), content_type="text/csv")

The sample file they attached (sample-export.csv, 4 rows):
id,product,net,vat,total
1041,"Desk lamp, brass",40.00,8.00,48.00
1042,"12"" monitor arm",65.00,13.00,78.00
1043,Cable tray,12.50,2.50,15.00

Our app runs on Heroku, where a request that doesn't send its first byte within 30 seconds gets cut off, and after that it has to keep sending something at least every 55 seconds. I can't read code well. Should I pay them?
```
