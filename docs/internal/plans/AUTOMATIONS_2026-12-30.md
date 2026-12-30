# Automations for Athena: "when this happens, check that, then do this"

_Plan, 2026-12-30. Built the same day: see Built, at the end._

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
- Each has a cooldown, a daily cap and one run at a time per task; a chain of automations setting each other off stops after 3. What led to an agent's run or a team's message is saved with that work in the data folder (never in the project's folder or a backup), so the count and a webhook's marks go on after a restart.
- Webhook content stays fenced as data, and "ask before risky steps" carries over. Outbox drafts still wait for you.

## Decided (2026-12-30)

- **Code:** both projects have the same owner, so files are ported where they fit, not rewritten.
- **The Brain** may switch automations on and off.
- **Releases:** all 8 steps in one pull request.

## Built

- **Shared rules** (`shared/automations/`): `graph.ts` (steps and builder edits), `validate.ts`, `layout.ts`, `template.ts` (`{{names}}`), `run.ts` (what starts it, what each question answers, and a test's walk), `replay.ts` (the log gone over), `recipes.ts`. No zod here: the page uses them. The shape is checked in `shared/api/automations.ts`.
- **Events** (`server/automations/events.ts`): tasks, posts and routine runs call `happened()` where they are saved. The log keeps 200 per project, for 30 days, with long texts cut.
- **Chains:** a run remembers how many automations led to it (`depth`), and what it changes carries that on. An event 3 deep starts nothing. An agent's run and a team's messages remember what led to them (`remember()`, `causeOf()`), so tool calls over MCP and work that outlives the run count too.
- **Webhook origin:** `WebhookOrigin` goes along on runs, events, tasks, posts and routines a webhook led to. There, agents ask first, and names whose text may be the sender's (what happened, and the results of steps that used it) are fenced like `webhook.*`. A run's record never holds the body.
- **Engine** (`server/automations/engine.ts`): one step at a time, each saved as it goes. At most 3 runs of one automation at once; a run that waits for your OK gives its place to the next. 50 runs are kept, and 20 that were held back.
- **Testing** (`server/automations/tryout.ts`): `POST /automation-test`, on the steps as they are on the page. Testing the saved steps notes their code (`tested`), which is what lets the Brain switch them on.
- **Webhooks:** a webhook has a `routineId` or an `automationId`. What was sent stays with its delivery, never in the log of events, so removing it there removes it from tests too. Its values reach agents fenced as data.
- **The Brain** (`server/automations/brain.ts`): one tool, `automation`. How a graph is written is a look-up, not part of every prompt. Out of reach in private conversations, like the board.
- **Not done:** moving steps by drag and drop, several triggers in one automation, and a loop over a list.
