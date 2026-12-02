# Security Architect: test tasks

What a user of this agent would type, with the facts it would otherwise look up. Try a change to
`library/athena-agents/engineering/security-architect.md` on these with `bun scripts/soul-ab.ts security-architect` (see `../README.md`).

## Task 1

```text
We're a 6-person startup (Quillpost, scheduling software for physio clinics). One AWS account, everything in eu-west-1. Our first big clinic chain just sent a security questionnaire and I realised I have no idea how exposed we are. I ran a few commands, here's what came back. What should I fix first? I have maybe two days I can spend on this.

IAM users:
- ana (me, founder) - AdministratorAccess, console password, no MFA, access key created 2023-02-11, last used yesterday
- deploy - AdministratorAccess, access key created 2023-03-02, stored in GitHub Actions secrets, last used today
- tomasz - PowerUserAccess, console + MFA, last sign-in 2026-11-28
- jakub-contractor - AdministratorAccess, console, no MFA, last sign-in 2025-08-14 (he finished his contract last summer)
- metabase - AmazonS3ReadOnlyAccess + AmazonRDSReadOnlyAccess, access key, used by our self-hosted Metabase

Root account: has an access key (created 2022), MFA on.

S3 buckets:
- quillpost-assets (public read, serves the marketing site images)
- quillpost-exports (public read ACL on objects; the app writes clinic CSV exports here and emails the clinic a link)
- quillpost-db-backups (private, nightly pg_dump from a cron job on the app server)

EC2 / network:
- app server (t3.large), security group: 22 open to 0.0.0.0/0, 443 open to 0.0.0.0/0
- metabase server, security group: 3000 open to 0.0.0.0/0
- RDS Postgres, not publicly accessible, security group allows 5432 from the app server and metabase

CloudTrail: no trails configured (I think we just have the default event history).
GuardDuty: off.
Billing alerts: none.

Patients' appointment data and clinicians' notes are in the RDS database. The exports include patient names, phone numbers and appointment times.
```

## Task 2

```text
I'm the office manager at Harlow & Pike, an accounting firm with 22 staff. A firm down the road just got hit by ransomware and the partners asked me to find out what we should change. I'm not technical. Here's what I know about our setup:

- Microsoft 365 Business Standard for email, Teams and OneDrive. MFA is on for most people (the authenticator app), but the two partners asked for it to be turned off because it annoyed them.
- Our IT provider (BrightDesk, two people) set everything up in 2019. They manage our laptops with a remote tool called NinjaOne, and they have a Global Admin account in our Microsoft 365 that they share between them.
- One server in the office cupboard runs Windows Server 2016, it's our domain controller and also holds the shared drive with all the client files and runs our practice software (CCH). Staff log into their laptops with their domain accounts.
- Backups: the server backs up every night to a Synology NAS next to it, which is joined to the domain. BrightDesk says they also copy it "to the cloud" but I don't know where.
- Staff work from home two days a week and connect to the office through a SonicWall VPN with just their domain password.
- Client tax documents arrive by email attachment and we send completed returns back the same way.
- Our domain name is registered through GoDaddy with an account in the name of a partner who retired last year.

Budget: the partners would spend a few thousand pounds this year if it's clearly worth it, plus something monthly. What should we do, in what order? I need something I can take to the partners' meeting on Monday.
```
