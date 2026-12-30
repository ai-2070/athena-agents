# Automations for Athena: "when this happens, check that, then do this"

_Plan, 2026-12-30. Nothing here is built yet._

**Goal:** automations like those in our other dashboard (one trigger, yes/no conditions, actions, on a canvas), about Athena's own work instead of customers.

## What I found

- The other dashboard: a tree of at most 30 steps, automatic layout (no dragging, no canvas library), versions, a trace per run, dry run, recipes, cooldowns and daily caps.
- Athena has routines (schedule or webhook → agents) and an older linear step runner, `server/workflows.ts`. Neither reacts to events or branches.
- In Athena's code, "workflows" means **teams**. So this is a new `automations` collection and page; routines and teams stay as they are.

## What an automation can contain

- **Triggers:** a schedule; a board task added, moved, tagged or assigned; an Outbox post posted, failed or rejected; a routine finished or failed; a webhook; Run now.
- **Conditions (Yes/No):** the event's fields; open board tasks; whether an earlier step's answer contains something; an agent's yes/no answer.
- **Actions:** create or change a board task; ask an agent or team; run a routine; wait for your OK; draft to the Outbox; notify you. Later steps can use earlier results, such as `{{ask.output}}`.

## Build order

1. **Rules** (`shared/automations/`): port the other dashboard's `schema`, `validate`, `edit`, `layout`, `template` and `evaluate` with their tests; swap customer facts and events for Athena's.
2. **Events:** `server/automations/events.ts`, called where tasks, Outbox posts and routine runs are saved (today's `board` event carries only ids). Keeps a short log per project for testing.
3. **Engine** (`server/automations/`): written new, since the other one is built on Postgres and customers. It runs in the event's own project, saves a trace per step, can be stopped, and marks runs cut off by a restart. Reuses `due()`, `askAgent`, `startWork`, `requestApproval` and `draftPost`.
4. **API and storage:** contract and handlers in `shared/api/` and `server/api/`; versions, `.dashboard` sync and backups (restored ones come back off); Keep awake and "stop everything" include them.
5. **Page:** port the canvas, step outline, step forms and test dialogs onto Athena's own controls, theme and `rpc`. Automations in the menu, under Routines: list, recipes, builder, run history drawn on the canvas.
6. **Test before switching on:** try it on a recent event, or replay the log. Shows what would happen; starts no agents and changes nothing. An agent's yes/no shows as "would ask".
7. **Webhooks and Brain:** a webhook can start an automation as well as a routine; the Brain gets list, create, change, test, run and switch on or off.
8. **Recipes and docs:** about 8 recipes (failed routine → task, task in Review → reviewer agent, new GitHub issue → triage), README, guide, `bun run check`.

## Safety

- New automations start off, the Brain's too. The Brain may switch one on once it has tested that version; it says so in its answer and in the activity log.
- Each has a cooldown, a daily cap and one run at a time per task; a chain of automations setting each other off stops after 3.
- Webhook content stays fenced as data, and "ask before risky steps" carries over. Outbox drafts still wait for you.

## Decided (2026-12-30)

- **Code:** both projects have the same owner, so files are ported where they fit, not rewritten.
- **The Brain** may switch automations on and off.
- **Releases:** steps 1–6 first, then 7–8 (webhook triggers, Brain tools, recipes). Not answered yet, so this is the default.
