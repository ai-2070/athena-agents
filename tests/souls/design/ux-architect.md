# UX Architect: test tasks

What a user of this agent would type, with the facts it would otherwise look up. Try a change to
`library/athena-agents/design/ux-architect.md` on these with `bun scripts/soul-ab.ts ux-architect` (see `../README.md`).

## Task 1

```text
I run Crewboard, a scheduling app for small cleaning companies (owners with 3 to 25 cleaners). The web app sidebar has grown to this, in this order:

Home, Calendar, Jobs, Clients, Team, Timesheets, Payroll Export, Invoices, Quotes, Hub, Insights, Templates, Automations, Integrations, Marketplace, Settings, Help

Hub is the inbox where cleaners' messages and client requests land. Insights is charts. Templates holds job checklists AND invoice/quote layouts. Automations is where recurring jobs and reminder texts are set up. Marketplace is add-ons we sell (we make maybe 4% of revenue there).

From the last 30 days of clicks (owners only): Calendar 41%, Jobs 14%, Hub 12%, Invoices 9%, Clients 8%, Team 5%, Timesheets 4%, everything else under 2% each.

Support tickets last quarter, top "can't find it" ones: "how do I make a job repeat every week" (63 tickets, it's in Automations), "where do I change what cleaners have to tick off" (28, Templates), "how do I see what a cleaner did at a house" (22, it's inside the job), "where's the client's door code" (19, it's in Clients > notes).

Coming in the next six months: client self-booking page, cleaner availability/time off, supply inventory.

What should the navigation be? We're a team of 4 and the developer wants something he can build.
```

## Task 2

```text
We make Notewell, a note-taking app that's been single-user only. Next quarter we're adding shared team spaces so small teams (2-10 people, mostly agencies and consultancies) can share notebooks. The owner pays per seat. Roles we've decided on: Owner, Editor, Viewer. People can already have a personal Notewell account with their own notes.

I need the flow for inviting someone to a team space and them joining, plus what the screens are. Our designer will make it pretty; I need the structure and all the cases our dev will ask about. Web and mobile app.
```
