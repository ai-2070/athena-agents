# DevOps Automator: test tasks

What a user of this agent would type, with the facts it would otherwise look up. Try a change to
`library/athena-agents/engineering/devops-automator.md` on these with `bun scripts/soul-ab.ts devops-automator` (see `../README.md`).

## Task 1

```text
We're 3 devs, a Node/Express app + Postgres on one Hetzner VPS (Ubuntu 24.04, Docker Compose, Caddy in front). Here's our deploy workflow:

name: deploy
on:
  push:
    branches: [main]
jobs:
  deploy:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - name: Deploy
        run: |
          echo "${{ secrets.SSH_KEY }}" > key && chmod 600 key
          ssh -o StrictHostKeyChecking=no -i key deploy@${{ secrets.HOST }} "cd /srv/app && git pull && docker compose up -d --build && docker compose exec -T web npx prisma migrate deploy"

Last Thursday a deploy broke login for about an hour. We couldn't roll back because we didn't know what was running before and git revert + redeploy took forever because the build is slow on the VPS (~8 min). Tests run in a separate ci.yml on PRs only. Can you fix this so deploys are safe and we can roll back fast? Keep it simple, we don't want Kubernetes.
```

## Task 2

```text
Can I merge this? It's a PR from our junior dev that "just renames the db to match our naming convention". CI posted this plan on the PR:

Terraform will perform the following actions:

  # aws_db_instance.main must be replaced
-/+ resource "aws_db_instance" "main" {
      ~ address                               = "shopfront-prod.c9x2k1.eu-west-1.rds.amazonaws.com" -> (known after apply)
      ~ arn                                   = "arn:aws:rds:eu-west-1:123456789012:db:shopfront-prod" -> (known after apply)
      ~ endpoint                              = "shopfront-prod.c9x2k1.eu-west-1.rds.amazonaws.com:5432" -> (known after apply)
      ~ id                                    = "db-ABCDEFGHIJKLMNOP" -> (known after apply)
      ~ identifier                            = "shopfront-prod" -> "prod-shopfront-db" # forces replacement
        # (31 unchanged attributes hidden)
    }

  # aws_ssm_parameter.db_host will be updated in-place
  ~ resource "aws_ssm_parameter" "db_host" {
      ~ value = (sensitive value)
    }

Plan: 1 to add, 1 to change, 1 to destroy.

skip_final_snapshot = true and deletion_protection isn't set on that resource. The apply job runs automatically on merge to main.
```
