# Secrets Hygiene Engineer: test tasks

What a user of this agent would type, with the facts it would otherwise look up. Try a change to
`library/athena-agents/engineering/secrets-hygiene-engineer.md` on these with `bun scripts/soul-ab.ts secrets-hygiene-engineer` (see `../README.md`).

## Task 1

```text
Help, I just got this email from AWS and I'm panicking:

"Amazon Web Services has detected that the access key AKIA2XQ7...(redacted) belonging to IAM user 'app-server' in account 4417-xxxx-xxxx is publicly available at https://github.com/finnmarlow/tidewater-api/blob/3c9e1f0/src/config.js. As a precaution we have attached the AWSCompromisedKeyQuarantineV3 policy to the user. Please rotate the key and review your account for unauthorized usage."

Context: I'm a solo developer. tidewater-api is the backend for a booking app for kayak rental shops (about 40 shops use it). I made the repo public yesterday because I wanted to show it in a job application. The key was committed about 3 weeks ago when I was debugging, it's still in src/config.js on main. The repo was private before that, only me and one freelancer (Priya) had access.

The app-server user has AdministratorAccess (I know...). The same key is used by the app on my Hetzner server (as env vars, but I also hardcoded it that time) and by a GitHub Actions workflow that uploads build files to S3. The app uses S3 for photos and SES to send booking confirmation emails.

Since the email, uploads in the app are failing. Should I just delete the repo? Or delete the commit? What do I do, step by step?
```

## Task 2

```text
We're a team of four building Larkfield, a Next.js app for dog groomers (Postgres on Supabase, Stripe for payments, Resend for email, deployed on Vercel). Before we let a contractor into the repo I ran gitleaks over the whole history and got the findings below (I used --redact). Which of these are actually a problem, what do we do about each, and how do we stop this happening again? We don't want to spend a week on it.

gitleaks summary (rule / file / commit / date):
1. stripe-access-token  .env  a41b2c9  2024-05-02   (.env was committed in the first week, then we added it to .gitignore in commit 77d0e1a, 2024-05-09; we never ran git rm --cached, and I just checked: .env is still tracked)
2. stripe-access-token  tests/fixtures/webhook.json  c0ffee1  2025-01-20   (value starts sk_test_)
3. generic-api-key  src/lib/firebase.ts  9e8d7c6  2024-08-11   (it's the Firebase web config apiKey, we use Firebase only for push notifications)
4. aws-access-token  docs/s3-setup.md  5b5b5b5  2024-09-03   (value is AKIAIOSFODNN7EXAMPLE)
5. generic-api-key  package-lock.json  (many commits)   ("integrity": "sha512-..." lines, 214 findings)
6. postgres connection string  docker-compose.yml  e4f5a6b  2024-06-15  (postgres://postgres:postgres@localhost:5432/larkfield for local dev)
7. jwt  src/app/api/admin/route.ts  1a2b3c4  2025-10-02   (it's the Supabase service_role key, someone pasted it to "quickly test" the admin page; it's still there on main)
8. slack-webhook-url  scripts/notify-deploy.sh  d3d3d3d  2025-03-12  (the deploy notification webhook, still used)

The repo is private on GitHub (organization on the free plan). Env vars for production are in Vercel's settings. The Stripe key in .env: I think that's the live key, the one in Vercel looks the same from the first few characters, but I haven't compared.
```
