# Eve's local store

This package selects `@workflow/world-local` 5.6.0 through Eve's public custom-world option.
Eve otherwise substitutes its own compiled copy for that package name. The factory imports it at
runtime because the store reads its own package metadata; both packages stay external in the
runtime build and are copied into the desktop package. The factory protects queue deliveries with
a private process token and requeues active work after the store has recovered.

Since Eve 1.5.0 the store, not Eve, says which Workflow spec its new runs use. Athena's steering, retries and
restores rely on spec 9 runs. Since 5.6.0 the store makes them by default; `runtime/eve/launch.mjs` still sets
`WORKFLOW_SPEC_VERSION=9` before Eve loads, so a store that defaults to spec 8 can't slip in.

Since 5.6.0 the store keeps everything in one SQLite file (`.eve/.workflow-data/world.db`, through `bun:sqlite` in
the runtime and `node:sqlite` in tests). Each event commits with its step, run, wait and hook changes, or not at
all. Up to 5.3.0 it wrote one JSON file per record, and Athena patched it for two failures there: a crash between a
step's terminal claim, its checkpoint and its event left the step unable to finish, and on Windows a file held open
(an antivirus scan, say) couldn't be renamed over, which stalled work. Neither can happen in one transaction, so the
patch is gone. The JSON files of earlier runs are no longer read; the Eve update retires those sessions anyway
(`server/eve/version.ts`), and the files can be deleted.

`bun run eve:recovery` kills the actual runtime while it saves a finished step (inside that transaction) and
during a model call. Both must resume without another input, and only an unfinished model call may run again.
`tests/server/eve-world.test.ts` checks finished and failed steps across a restart. CI repeats the process
checks on Windows and Linux; desktop smoke repeats them against the relocated package and its bundled Bun.
Renovate waits for approval on its dashboard before it updates this package: run those checks when it does.
