# Code Reviewer: test tasks

What a user of this agent would type, with the facts it would otherwise look up. Try a change to
`library/athena-agents/engineering/code-reviewer.md` on these with `bun scripts/soul-ab.ts code-reviewer` (see `../README.md`).

## Task 1

````text
I run a small SaaS (Tally, invoicing for freelancers) and I'm not a strong programmer. Cursor wrote this PR so account owners can invite teammates. The tests pass. Can I merge it?

PR description: "Add team invites. Owners can invite a teammate by email; the invite link lets them join the team."

```diff
diff --git a/src/routes/invites.ts b/src/routes/invites.ts
new file mode 100644
--- /dev/null
+++ b/src/routes/invites.ts
@@ -0,0 +1,27 @@
+import { Router } from 'express';
+import { db } from '../db';
+import { sendEmail } from '../email';
+import { requireAuth } from '../auth';
+
+export const invites = Router();
+
+invites.post('/teams/:teamId/invites', requireAuth, async (req, res) => {
+  const { email, role } = req.body;
+  const token = Math.random().toString(36).slice(2);
+  await db.invite.create({
+    data: { teamId: req.params.teamId, email, role, token, invitedBy: req.user.id },
+  });
+  sendEmail(email, 'You are invited to Tally', `Join here: https://app.tally.example/join/${token}`);
+  res.json({ ok: true });
+});
+
+invites.get('/join/:token', requireAuth, async (req, res) => {
+  const invite = await db.invite.findFirst({ where: { token: req.params.token } });
+  if (!invite) return res.status(404).send('Invite not found');
+  await db.membership.create({
+    data: { teamId: invite.teamId, userId: req.user.id, role: invite.role },
+  });
+  res.redirect('/dashboard');
+});
diff --git a/prisma/schema.prisma b/prisma/schema.prisma
--- a/prisma/schema.prisma
+++ b/prisma/schema.prisma
@@ -48,3 +48,13 @@ model Membership {
   role   String
 }
+
+model Invite {
+  id        String   @id @default(cuid())
+  teamId    String
+  email     String
+  role      String
+  token     String
+  invitedBy String
+  createdAt DateTime @default(now())
+}
diff --git a/tests/invites.test.ts b/tests/invites.test.ts
new file mode 100644
--- /dev/null
+++ b/tests/invites.test.ts
@@ -0,0 +1,12 @@
+it('creates an invite', async () => {
+  const res = await request(app).post('/teams/t1/invites').set(authAs(owner)).send({ email: 'a@b.com', role: 'member' });
+  expect(res.body.ok).toBe(true);
+});
+
+it('joins a team', async () => {
+  await db.invite.create({ data: { teamId: 't1', email: 'a@b.com', role: 'member', token: 'abc', invitedBy: owner.id } });
+  const res = await request(app).get('/join/abc').set(authAs(member));
+  expect(res.status).toBe(302);
+});
```

Roles in our app are 'owner', 'admin' and 'member'. Owners can delete the team and change billing.
````

## Task 2

````text
Can you review Jonas's PR before I merge it? It's our Flask app for Lernwerk (online courses). PR title: "Move Stripe webhook to its own module, add subscription renewals". CI is green; no tests were changed.

```diff
--- a/app/payments.py
+++ b/app/payments.py
@@ -88,18 +88,1 @@
-@bp.route("/stripe/webhook", methods=["POST"])
-def stripe_webhook():
-    payload = request.get_data()
-    sig = request.headers.get("Stripe-Signature")
-    try:
-        event = stripe.Webhook.construct_event(payload, sig, current_app.config["STRIPE_WEBHOOK_SECRET"])
-    except (ValueError, stripe.error.SignatureVerificationError):
-        abort(400)
-    if ProcessedEvent.query.get(event["id"]):
-        return "", 200
-    handle_event(event)
-    db.session.add(ProcessedEvent(id=event["id"]))
-    db.session.commit()
-    return "", 200
+from app.webhooks import stripe_webhook  # noqa: F401
--- /dev/null
+++ b/app/webhooks.py
@@ -0,0 +1,19 @@
+import json
+from flask import request
+from app import bp, db
+from app.models import Enrollment, User
+
+
+@bp.route("/stripe/webhook", methods=["POST"])
+def stripe_webhook():
+    event = json.loads(request.data)
+    obj = event["data"]["object"]
+    if event["type"] == "checkout.session.completed":
+        user = User.query.filter_by(email=obj["customer_details"]["email"]).first()
+        db.session.add(Enrollment(user_id=user.id, course_id=obj["metadata"]["course_id"]))
+    elif event["type"] == "invoice.paid":
+        user = User.query.filter_by(stripe_customer_id=obj["customer"]).first()
+        for e in user.enrollments:
+            e.expires_at = e.expires_at + timedelta(days=30)
+    db.session.commit()
+    return "", 200
```

For context: handle_event() in payments.py also handles charge.refunded (removes the enrollment) and customer.subscription.deleted. Users can buy single courses or a monthly "all courses" subscription.
````
