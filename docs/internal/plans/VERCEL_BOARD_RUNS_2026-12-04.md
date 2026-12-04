# Tasks board runs on vercel/board

4 December 2026. Branch `LZL0/board`. Against `@vercel/board` 0.60.0 (Apache-2.0, first published 1 October 2026, new
versions most days).

## What we wanted

Redo the Tasks board on [vercel/board](https://github.com/vercel/board), a message board for people and agents where a
task is a thread with a state the board keeps (`waiting`, `ready`, `claimed`, `blocked`, `completed`, `failed`,
`canceled`), a claim is a lease with a fencing token, and coding agents outside the app claim work with `vb`.

## What we found (each checked against the package)

- **It runs where we run.** `local()` keeps a board in SQLite through `node:sqlite` (`process.getBuiltinModule`), which
  works under Bun 1.4 (the app), Node 22 and 26 (Vitest) and inside the desktop bundle (`Bun.build`, about 1.7 MB more).
  `server/memories/sqlite.ts` already uses `node:sqlite` the same way.
- **A task's life goes one way; a kanban card's doesn't.** `completed` and `canceled` are final (`reopen` only takes
  `failed`), a thread becomes a task once (`#2 is a task already`), and while a task is claimed only the claim can block
  it (the owner can still `cancel`). Our cards move freely: Done back to To do, a check sending work back.
- **Cards don't fit its messages.** Text is at most 10,000 characters (our descriptions and comments have no limit, on
  purpose: `TASK_PICKUP_2026-11-03.md`). Labels are 64-character keys and 256-character values. A message has no field
  for our own data, so files, the work record, timestamps, rank and long blocked reasons would have to be a JSON block in
  the text.
- **Assigning to a profile doesn't work in-process.** On `local()`, `board.as('x')` writes as `board:client:x`, but
  `for` takes only `board:client+x`, so no handle can claim a task kept `for` a profile. We don't use `for`: the
  dashboard claims for the worker itself.
- **Profiles** take lowercase letters, numbers, `-` and `_`. Long ones are refused (Vercel's board allows 32).

## What we chose

The cards stay ours (`board.json`, with its limits, folder saves and backups as they are). **The runs are vercel/board
tasks.** Asked twice, with the findings above; the first answer was "cards as threads", changed once the message limits
were known.

## What is built

`server/workruns.ts`, run from the board loop's pass (`boardwork.ts`, after it settles the cards):

- One run board per project, `local({ dir: data/projects/<id>/runs })`, opened (and the package loaded) the first time
  a card there has work. Closed at shutdown, when its project is removed, and after each test file.
- **Work going on a card** gets a task in channel `work`: text `Task #n on the Tasks board of project "…": title` and the
  description (cut to 10,000), labels `card`, `number`, `op` (the work's `operationId`), `worker` (`brain`,
  `agent:<id>`, `team:<id>`) and `handed` once the Brain hands it on. It's made with `id: operationId`, so it's never
  made twice. The worker claims it as its profile (`workerProfile`: `agent-<id>`, shortened and given a hash when the id
  doesn't fit) with a 15-minute lease, renewed when less than 5 minutes are left.
- **Work that ends** ends its run: In review → `complete` (the worker's last comment as the result), blocked → `block`
  (kind `blocked`, the reason), needs-review → `fail` (the note), stopped → `cancel`. A failed or blocked run whose
  work goes again (Check saved work) is reopened or unblocked and claimed again.
- **Open runs whose card is gone, or whose card started newer work,** are canceled.
- **Claim tokens** are `HMAC(secret, operationId)`, with the secret in `data/run-claims.json`, so after a restart the
  dashboard writes through the claims it made, and a lease that ran out is claimed again with the same token.
- Nothing here changes a card. A failure is logged once (`Tasks board runs: …`) and tried again on the next pass.

Tests: `tests/server/workruns.test.ts`. A bundled run was checked by hand (`bun build` with the desktop build's options,
against a throwaway data folder).

## Next: agents outside the app

The headline gain is a coding agent outside the app (Claude Code or Codex in a terminal) picking up a run with
`vb tasks claim --ready work`, and its replies coming back as comments on the card. That needs:

1. **Serving the run board.** `board({ backend, url, authenticate })` and `fetch` on its own path. Today every non-GET
   `/api/` request needs `x-dash: 1`, and `vb` can't send it. Options: a separate listener on its own localhost port
   (like the webhooks listener), or a path the security checks let through only with a board token. `vb serve`'s
   token file (`~/.config/board/…`) is the model for how a local CLI gets one.
2. **Who may claim.** Runs are claimed by the dashboard for its own workers at once. For outside agents, a card would
   need a "for an outside agent" assignee whose runs are left `ready` for `vb` to claim.
3. **Replies back.** A watcher (`board({ watch })`) on the `work` channel that copies an outside agent's replies onto
   the card as comments, and settles the card from its `complete` or `fail`.
4. **Package churn.** Pin the version (done: `0.60.0` in `package.json`) and read the changelog before each update.
