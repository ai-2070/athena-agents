# AGENTS.md

Guidance for AI coding agents working in this repo. For what the app does, read `README.md` (`docs/guide.md` is the
long version).

## What this is

**Athena Agents** (formerly Blacksite; the server still finds project and backup folders made under that name): a
local, login-free command center for AI agents. A Bun + TypeScript server (`server/`) on `127.0.0.1:4800` and a browser
app (`web/`) bundled into `public/dist`. User state is plain JSON under `data/` (git-ignored). Mainly used on Windows;
CI also runs on Linux.

## Commands

```powershell
bun install
bun run dev          # Vite hot reload for the page, server restarts on change; --no-hot: the bundle only
bun run typecheck    # bun check for server/, web/ and runtime/eve/ (a tsconfig each)
bun run lint         # bun lint (rules in bunfig.toml); lint:fix applies safe fixes
bun run format       # bun fmt; format:check only reports
bun run test         # bun test, through scripts/test.ts: tests/server, then tests/web
bun run check        # typecheck + lint + format:check + test: run before you call a change done
bun run build        # bundle web/ and its Tailwind CSS into public/dist
bun run icons        # regenerate web/icons.ts after adding names in scripts/build-icons.ts
bun scripts/build-marble.ts   # redraw the light pages' marble (public/pantheon/marble.png)
bun server/index.ts --port 4900 --no-open   # a second instance
bun scripts/try-agent.ts <agentId> "message" [--port 4800] [--approve]
bun scripts/soul-ab.ts <agent> [--against <ref>]   # a library soul vs. its last version on tests/souls tasks
bun scripts/compaction-ab.ts [--chat <name>] [--model <m>]   # Eve's own compaction vs. the voiced one (tests/compaction)
bun run desktop:dev  # desktop app (needs Rust); desktop:build makes installers
bun scripts/build-desktop.ts && bun run desktop:smoke   # run the bundled server like the app does
```

Single test file: `bun run test tests/server/skills.test.ts` (any part of a path works; flags go to `bun test`). Plain
`bun test` refuses to run: it would skip the throwaway data folder. In scripts, `bun lint` and `bun check` need
`--no-script`, or they run the package.json script of that name. CI (`.github/workflows/ci.yml`) runs typecheck, lint,
format check, test and build on ubuntu and windows, plus a desktop job (stage, smoke test, Rust check) and the skill
scripts' tests (`python -m pytest tests/skills`, Python 3.11). `.github/workflows/desktop.yml` builds installers.

## Layout

- `server/index.ts`: HTTP server: security checks, oRPC routes, then non-JSON routes (files, uploads, OAuth callbacks,
  MCP bridge internals), WebSocket, static files.
- `shared/api/` (contracts), `server/api/` (handlers), `server/rpc.ts`: every JSON route and the chats' AI SDK streams,
  on oRPC (`docs/internal/plans/ORPC_PLAN.md`). `tests/server/rpc-moved.test.ts` lists the routes `index.ts` keeps.
  `server/api/refuse.ts` refuses with a status; `rpcAt(at)` in `web/client/rpc.ts` calls into a project that isn't open.
- `server/store.ts`: JSON storage: settings, secrets, projects, `collection<T>()`, chats, the event `bus` / `emit()`.
- `server/engines/`: engines that run agents (`claude.ts`, `codex.ts`, `hermes.ts`, `eve.ts`); `index.ts` starts runs.
  `server/eve/`, `runtime/eve/`, `runtime/eve-world/`: Eve bindings, worker and Workflow store.
- `server/tools.ts`: built-in agent tools, each with a `Risk` (`none` / `low` / `high`) that decides approval.
- `server/documents.ts`, `server/pdfworker.ts`: text of PDF and Office files. The PDF worker imports nothing of the
  app's and is its own entry in `scripts/build-desktop.ts`.
- `server/mcp-bridge.ts`: gives the dashboard tools to Claude Code and Codex over MCP.
- `server/brain.ts`, `overseer.ts`, `teams.ts`, `learning.ts`: the Brain, approvals review, team chats, self-improvement.
- `server/automations/`, `shared/automations/`, `web/automations/`: automations (event, check, action): the engine, the
  rules both sides share, the builder (`docs/internal/plans/AUTOMATIONS_2026-12-30.md`). In code, "workflows" are teams.
- `server/gateways/`: Telegram, Slack and Discord bots that talk to the Brain, a team or an agent
  (`docs/internal/plans/CHAT_GATEWAYS_2026-11-01.md`); `server/private-conversations.ts` keeps each chat's own.
- `server/projectsync.ts`, `backup.ts`, `versions.ts`: auto-save into `<project>/.dashboard`, backups, version history.
- `server/voxel/`, `web/voxel/`, `shared/voxel.ts`: the voxel world (`docs/internal/plans/VOXEL_WORLD_PLAN.md`).
- `shared/`: code both sides import; `types.ts` is the source of truth for data shapes.
- `web/`: the browser app, almost all React on Base UI. Pages are in `web/views/`; `station.ts` (the three.js map) and
  the page shell `app.ts` still build plain DOM with `h()` from `web/core.ts`. Agent chats are `web/chat/*.tsx`.
- `web/ui/`: Base UI pieces. `overlays.tsx` draws dialogs and toasts (`modal()`, `confirmBox()`, `toast()` in
  `web/core.ts`); every React root comes from `createAppRoot` in `root.tsx` (a test checks).
- `web/client/`: the page's only way to the server (`rpc`, `api`, uploads, sockets). A test fails if other code
  writes `/api/`, `fetch(` or `new WebSocket(`.
- `web/styles/`: Tailwind CSS 4 (`app.css` entry, `base.css`, `components.css`, `pantheon.css` for the temple's parts).
- `web/theme.ts`, `web/look.ts`: light/dark (`isDark()`, `onThemeChange()`, `themeColor()`) and the accents.
- `public/`: `index.html`. `public/dist` is build output, never edit it.
- `scripts/dev.ts`, `scripts/vite-dev.ts`, `server/devpage.ts`: `bun run dev`. Production and desktop never use Vite.
- `skills/`: bundled skills. `athena` is the dashboard's own; the others are copied unchanged from GitHub (each
  `README.md` says from where). `BUNDLED` and `BUILTIN` in `server/skills.ts` list them.
- `library/athena-agents/`: the Agent library, one Markdown file per agent; its `README.md` is the format, checked by
  `tests/server/library.test.ts`.
- `src-tauri/`: the desktop app (Tauri 2), see `docs/desktop.md`. `scripts/build-desktop.ts` fills `src-tauri/app/`
  and `src-tauri/binaries/`.
- `docs/internal/plans/`: review notes and plans. `docs/internal/RELEASE_STEPS.md`: how to make a release, step by step.

## Code rules

- **TypeScript, strict, no `any`.** Use `unknown` and narrow. `catch (e)` is `unknown`.
- `verbatimModuleSyntax` + `erasableSyntaxOnly`: `import type` for types; no `enum`, `namespace` or constructor
  parameter properties.
- Relative imports include the `.ts` / `.tsx` extension.
- No `Bun.*` or `bun:` APIs in `server/` or `shared/`: use the `node:` ones. Scripts in `scripts/` may use Bun.
- Server and Eve code target ES2025 (Node 26); web stays on ES2023 for browsers. `shared/` is checked by both, so it
  keeps to ES2023 and has no DOM or Node types.
- **A JSON route** goes in its area's contract (`shared/api/`) and `server/api/`, never `server/index.ts`; the page
  calls it with `rpc`. Word schema errors in plain words. Outside `web/client/`, the page imports only types from
  `shared/api/`.
- New data shapes go in `shared/types.ts`. Server state goes through `store.ts` helpers (`collection`,
  `readJSON`/`writeJSON`, `dataPath`/`projectData`), not ad-hoc `fs` writes. Tell open tabs with `emit(type, payload)`.
- Style with Tailwind utilities and theme tokens (`text-dim`, `bg-panel-2`, `rounded-box`), not new CSS. Write class
  names whole (never `` `bg-${x}` ``). Keep classes that code or tests look up as markers.
  `docs/internal/plans/tailwind.md` has details.
- Comments are short and plain; explain why, not what.
- Lint: silence a single finding with `// eslint-disable-next-line <rule> -- <why>`, never per file.
- Formatting is `bun fmt` (single quotes, 120 columns); run `bun run format` before committing.
- The desktop app runs the server compiled to machine code (`scripts/compile-server.ts`), or bundled into one file on
  Linux and in cross-builds. So server imports must work with both: native modules, like node-pty, are listed in
  `external` in `scripts/build-desktop.ts` and in `scripts/compile-server.ts`; find files from `ROOT`, never
  `import.meta`; don't replace methods of built-in objects. Files read relative to `ROOT` must be copied in `scripts/build-desktop.ts`, and the
  app folder is read-only: write under `DATA` only.
- Large files (`web/views/station.ts`, `server/index.ts`): edit the relevant part; don't reformat unrelated code.
- `scripts/build-eve.ts` runs Eve's build tool on Bun (Eve's CLI takes `build` there from 1.22; before, Athena
  patched it). An Eve bump runs `bun run eve:build` and the Eve checks, and raises `EVE_GENERATION`
  (`server/eve/version.ts`). The build also bundles each module Eve loads only on first use (`requireEveInternal`) into
  `.output/server/eve-internal/`: without that, Eve looks for an `eve` package from the data folder and every new
  session fails wherever Bun can't quietly download one. It leaves out the TypeScript compiler, which only `run` asks
  for when it isn't on Bun, and stops if anything else in Eve starts to load it.

## Look

The app is a Greek temple: painted marble in light, black-gloss pottery on true `#000` in dark. Read `DESIGN.md` before
any visual change: what each piece is, where ornament may go and what to keep out (and the Brain chat's styling and
motion). Light/dark comes from `settings.look.theme` on `<html data-theme>`.

- Colour comes from theme tokens (`bg-bg`, `bg-panel`, `border-line`, `text-ink`, `text-dim`, `text-accent`), never
  hard-coded hex for chrome. The accent is user-picked: don't assume a hue. Green "on", amber "waiting", red "failed".
  `glyph`, `taenia`, `gilt` and `laurel` are the temple's paint: ornament only, never a state or a control.
- Ornament goes on structure (edges, tops, ends, empty pages), never behind text, in a list row or on a control. Use the
  pieces there are: `<Capital>`, `<Pediment>`, `<Temple>`, `<Dome>`, `<Laurel>` (`web/ui/temple.tsx`; `artEl()` in
  `web/ui/architecture.ts` for plain DOM), and `.frieze`, `.meander`, `.dentils` (`web/styles/pantheon.css`).
- Canvases, three.js and the terminal can't use `var()`: read `isDark()` / `themeColor()`, restyle on `onThemeChange()`.
- `font-brand` (Cinzel) is for page, section and dialog titles only, 14px and up; everything else is Geist.
- Sentence case everywhere (except the sidebar menu); mono only for code, paths, ids and keys. No uppercase
  letter-spaced captions, coloured glows or gradient text. Controls `rounded-ctl`, cards `rounded-box`.
- **Controls are components, not class strings**: `Button`, `IconButton` (`web/ui/button.tsx`), `Pill`, `Badge`, `Dot`,
  `Chip` (`web/ui/marks.tsx`), `Plate` (`web/ui/surface.tsx`); plain DOM uses `dom*` from `web/ui/dom.ts`. Their look
  lives in `web/ui/classes.ts`: don't restyle them from outside. Old class names (`btn`, `pill ok`…) are bare markers.

## Security boundaries (don't weaken these)

- The server listens on `127.0.0.1` only and checks the `Host` header.
- Every non-GET `/api/` request needs `x-dash: 1`; cross-site requests are refused via `Sec-Fetch-Site` (only the
  X/Reddit OAuth callbacks are exempt). `/api/internal/` needs the `x-dash-internal` token.
- Secrets (`data/secrets.json`) and account tokens never go to the browser, `<project>/.dashboard` or backups.
- Agent file access is limited to allowed roots (`insideRoots` in `server/util.ts`). Don't follow symlinks out of the
  data folder.
- New tools need an honest `Risk`: anything that deletes, runs code, sends messages or posts is `high`. The one
  recorded exception: the scene tools and writes inside the scene folder (`docs/internal/plans/HTML_SCENE_PLAN.md`,
  Decisions), because every change there is kept.
- A run belongs to the project it started in: use `withProject()` / the run's project, not the active one.
- Skill installs from GitHub only come from links the user typed, unless the user opted in.
- The webhooks listener (`server/webhooks/listener.ts`) is its own server on its own port and answers only
  `POST /h/<token>` and `GET /h/_check`: never route anything of the dashboard through it. A tunnel only ever points
  at the webhooks port, never the dashboard's: the tunnels Athena starts (`server/webhooks/tunnel.ts`) build their
  arguments from fixed parts and that port, and no agent tool starts or changes one. Webhook secrets stay in
  `data/webhook-secrets.json`; what a webhook sends reaches agents fenced as data.

## Tests

- Tests import from `'vitest'`, which `bun test` provides itself: there is no such package here.
- Server tests (`tests/server/setup.ts`) point `DASH_DATA`, `HOME` and `USERPROFILE` at a throwaway folder. Never bypass
  this or touch the real `data/` or home folder.
- Add or update tests with every behavior change: server in `tests/server`, DOM and React pieces in `tests/web`.
- Paths differ on Windows (long/short names, `\` vs `/`, case): compare resolved/real paths.

## User-facing text

UI copy, README and commit messages use short, plain words for non-technical users ("Needs you", "Back up this
project"). Keep `README.md` and `docs/guide.md` in step with behavior changes.

## Git

- Commit subjects: `Area: what changed, in plain words` (e.g. `Skills: ...`, `Test: ...`, `Review fixes (server): ...`).
- `bun.lock` is committed and CI uses `--frozen-lockfile`: update it with dependency changes.
- Never commit `data/`, `public/dist/`, `src-tauri/app/`, `src-tauri/binaries/`, logs or keys. `src-tauri/Cargo.lock`
  is committed.
