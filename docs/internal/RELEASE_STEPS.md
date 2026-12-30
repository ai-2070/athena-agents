# Release steps

How to release Athena Agents, written for an AI agent doing it from start to finish. Last followed for 1.6.0
(2026-12-30). `docs/desktop.md` explains how the builds, updates and signing work; this is what to do.

**In short:** green checks on `main` → set the version → CI green on that exact commit → push the tag → wait for the
draft → check its files → write the notes → publish.

## Rules

- **Only release when the user asks.** Tagging and publishing are two more steps past a push to `main`: being asked
  for one isn't being asked for the others.
- **Publishing can't be taken back.** Every installed app offers the update from that moment. Everything before it can
  still be fixed quietly.
- **Never tag a commit whose CI isn't green**, and never put a red run down to bad luck without reading its log. Before
  1.5.0, `main` was red because the Windows app couldn't find its own page.
- **Never make the GitHub release by hand.** The tag's build makes a draft with all the files. A release published
  without `latest.json` breaks the update check of every installed app.
- Never print, copy or commit the updater key (`TAURI_SIGNING_PRIVATE_KEY`). It lives in the repository's secrets.

## What you need

- `gh`, signed in with write access to `ai-2070/athena-agents` (`gh auth status`).
- The Bun version that `.github/workflows/*.yml` pin (`bun --version`), and Rust for the desktop checks.
- A bash shell with `perl` for the commands below: macOS and Linux have it, and on Windows Git Bash does. (They
  used GNU `sed` before 1.5.1, which macOS doesn't have.)

## 1. Look at where things stand

```sh
git fetch origin --tags
git status --short                          # must be empty
git log --oneline HEAD..origin/main         # must be empty: otherwise update first
LAST=$(gh release view --json tagName -q .tagName)
git log --oneline "$LAST"..HEAD             # what this release contains
gh run list --branch main --workflow CI -L 3
```

If CI on `main` is red, fix that first. `gh run view <id> --log-failed` has the reason.

**Pick the number** if the user didn't give one: a patch (1.5.0 → 1.5.1) for fixes and dependency updates, a minor
(1.5.0 → 1.6.0) for new features. Say which one you picked.

## 2. Check it on this computer

```sh
bun install --frozen-lockfile
bun run check                                              # types, lint, format, tests
bun scripts/build-desktop.ts && bun run desktop:smoke      # the app as it ships, a few minutes
```

If Eve or its Workflow store changed since the last release, also:

```sh
bun run eve:build && bun run eve:smoke && bun run eve:recovery && bun run eve:integration
```

An Eve update also needs `runtime/eve/package.json` updated and `EVE_GENERATION` raised (`AGENTS.md`,
`server/eve/version.ts`).

## 3. Set the version

It is written in seven files, eight places. `tauri.conf.json` reads it from `package.json`.

| File                   | Where                                             |
| ---------------------- | ------------------------------------------------- |
| `package.json`         | `version`                                         |
| `src-tauri/Cargo.toml` | `version` of the package                          |
| `src-tauri/Cargo.lock` | `version` under `name = "athena-agents"`          |
| `server/mcp-bridge.ts` | the MCP server's `version`                        |
| `server/mcp.ts`        | the MCP clients' `version`, twice                 |
| `server/reddit.ts`     | the user agent, `windows:athena-agents:<version>` |
| `server/webread.ts`    | the user agent, `athena-agents/<version>`         |

**Don't find and replace the old number everywhere.** The same number can belong to something else: at 1.5.0 it was also
the Bun version pinned in the workflows, `@types/bun`, and another crate in `Cargo.lock`. These change only ours:

```sh
NEW=1.5.1     # no "v"
perl -0pi -e 's/"version": "[^"]+"/"version": "'$NEW'"/' package.json
perl -0pi -e 's/^version = "[^"]+"/version = "'$NEW'"/m' src-tauri/Cargo.toml
perl -0pi -e 's/(^name = "athena-agents"\nversion = ")[^"]+"/${1}'$NEW'"/m' src-tauri/Cargo.lock
perl -pi -e "s/(name: '(dashboard|athena-agents)', version: ')[^']+'/\${1}$NEW'/" server/mcp-bridge.ts server/mcp.ts
perl -pi -e 's#(athena-agents[:/])[0-9]+\.[0-9]+\.[0-9]+#${1}'$NEW'#' server/reddit.ts server/webread.ts
git diff --stat                             # 7 files changed, 8 insertions(+), 8 deletions(-)
```

Any other count means a place moved: find it and update this page. Then check and commit it on its own:

```sh
bun install --frozen-lockfile && bun run typecheck && bun run format:check
git commit -am "App: set the version to $NEW"
git push origin HEAD:main
```

## 4. Wait for CI on that commit

```sh
SHA=$(git rev-parse HEAD)
gh run list --workflow CI --commit "$SHA" --json databaseId,status,conclusion
gh run watch <id> --exit-status --interval 30      # 10 to 25 minutes: run it in the background
gh run view <id> --json conclusion,headSha,jobs -q '.conclusion, .headSha, (.jobs[] | .name + ": " + .conclusion)'
```

- Read the conclusion itself. A wrapper script around `gh run watch` can exit 0 when the run failed.
- All six jobs must pass: Test, Desktop app and Skill scripts, each on Linux and Windows.
- Another push to `main` cancels the run in progress. Wait for the newest commit's run, and tag that commit.
- **If a test fails**, find out why. If it looks random, make it fail on purpose (freeze the clock, repeat it), fix it,
  push, and wait again.

## 5. Tag it

The tag is `v` and the version, annotated, with this message. The build stops if it doesn't match `package.json`.

```sh
git fetch origin && git rev-parse HEAD origin/main     # both the commit CI passed on
git tag -a "v$NEW" -m "Athena Agents $NEW" "$SHA"
git push origin "v$NEW"
```

## 6. Wait for the installers

The tag starts **Desktop apps** (`.github/workflows/desktop.yml`): six builds, then a job that makes the draft release.
It has taken between 18 and 68 minutes.

```sh
gh run list --workflow "Desktop apps" --branch "v$NEW" --json databaseId,status,conclusion
gh run watch <id> --exit-status --interval 60          # in the background
```

If one build fails there is no draft, and nothing has reached anyone:

- **A hiccup** (a download, a runner): `gh run rerun <id> --failed`, once the other builds are done (they are kept). A
  build that is `cancelled` without a single step never got a computer: its annotation says "not acquired by Runner".
  At 1.6.0 that took three tries for macOS Intel; https://www.githubstatus.com says when GitHub is short of them.
- **Something in the code**: fix it on `main` and wait for CI again. Then ask the user whether to move the unpublished
  tag to the fix, or to leave it and release the next patch version. Don't delete or move a pushed tag on your own,
  and never one that was published.

## 7. Check the draft

```sh
gh release view "v$NEW" --json isDraft,assets -q '.isDraft, (.assets | length), (.assets[] | "\(.name) \(.size) \(.state)")'
# the same files as last time, apart from the version: prints nothing when they match
LASTV=${LAST#v}
diff <(gh release view "$LAST" --json assets -q '.assets[].name' | sed "s/${LASTV//./\\.}/V/" | sort) \
     <(gh release view "v$NEW" --json assets -q '.assets[].name' | sed "s/${NEW//./\\.}/V/" | sort)
gh release download "v$NEW" -p latest.json -O -
```

- **23 files**, all `uploaded`: 12 for the installers and updates, 10 signatures (`.sig`), and `latest.json`.

  | System              | Files                                              |
  | ------------------- | -------------------------------------------------- |
  | Windows x64         | `_x64-setup.exe`, `_x64_en-US.msi`                 |
  | Windows Arm         | `_arm64-setup.exe`                                 |
  | macOS Apple silicon | `_aarch64.dmg`, `_aarch64.app.tar.gz` (the update) |
  | macOS Intel         | `_x64.dmg`, `_x64.app.tar.gz` (the update)         |
  | Linux x64           | `_amd64.deb`, `.x86_64.rpm`, `_amd64.AppImage`     |
  | Linux Arm           | `_arm64.deb`, `.aarch64.rpm`                       |

  Each has a `.sig` except the two `.dmg`s.

- **`latest.json`** names the new version, and every platform in it has a link to this tag and a `signature`.
- **Sizes** are near the last release's. If they jumped, find out what grew before publishing, and say so in the notes.
  (1.5.0 grew by 10 to 35%: the Bun inside it went from 107 to 159 MB. 1.6.0
  grew by 5 to 12%: the Eve build packed the TypeScript compiler, left out since, and Python for its
  sandbox.)

## 8. Write the notes

Read two or three earlier ones for the tone (`gh release view "$LAST" --json body -q .body`), and the commits and pull
requests since the last tag. Write them to a file outside the repo.

- For people who use the app, not for developers: short, plain words, what they will notice. Sentence case.
- Start with one or two sentences that sum it up, with no heading above them.
- Then `## What's new`, `## What's fixed` or `## What's changed`, whichever fits. Each point starts with a few words in
  bold.
- Only say what is true and checked. Leave out bugs that never reached a release.
- **When Eve was updated**, say that its agents start fresh sessions, unfinished work is marked as interrupted, and
  chats stay.
- **When running from source needs a newer Bun**, say so, and change the number in the install section.
- For the dependencies that changed, read their changelogs for anything a user would notice.

Keep the rest as it is:

```markdown
One or two sentences that sum up the release.

## What's new

- **The thing in a few words.** What it does for you, and where to find it.

## Install

If you already have the desktop app, it will offer this update. Otherwise:

| System                         | File                                                            |
| ------------------------------ | --------------------------------------------------------------- |
| Windows (x64 or Arm)           | `…_x64-setup.exe` or `…_arm64-setup.exe` (or the `.msi` on x64) |
| macOS (Apple silicon or Intel) | `…_aarch64.dmg` or `…_x64.dmg`                                  |
| Linux (x64 or Arm)             | `.deb`, `.rpm`, or `.AppImage` on x64                           |

The installers aren't signed yet. On Windows, choose **More info → Run anyway**. On macOS, Control-click the app in Finder and choose **Open**.

From the source code (with [Bun](https://bun.sh) 1.5+): `git pull && bun install && bun run start`.

## All changes

<details>
<summary>Every change in NEW</summary>

## What's Changed

- Title of a pull request by @author in https://github.com/ai-2070/athena-agents/pull/123
- Subject of a commit made straight on main (1234abcd)

**Full Changelog**: https://github.com/ai-2070/athena-agents/compare/vLAST...vNEW

</details>
```

## 9. Publish

```sh
gh release edit "v$NEW" --title "Athena Agents $NEW" --notes-file <notes.md> --draft=false --latest
```

Then check what people and installed apps now get:

```sh
gh release view "v$NEW" --json isDraft,url,body
gh api repos/ai-2070/athena-agents/releases/latest -q .tag_name                                      # v$NEW
curl -sL https://github.com/ai-2070/athena-agents/releases/latest/download/latest.json | head -c 80  # its version
curl -sIL -o /dev/null -w '%{http_code}\n' \
  "https://github.com/ai-2070/athena-agents/releases/download/v$NEW/Athena-Agents_${NEW}_x64-setup.exe"   # 200
```

The notes can still be edited with the same command. The files shouldn't be: their signatures are in `latest.json`.

## 10. Tell the user

Give the link, what went in, anything you fixed on the way, and what you did **not** check (the app wasn't clicked
through by hand, say). If a step here was wrong or missing, fix this page.

## If a published release is bad

Tell the user right away, and let them decide. To stop offering it, make the last good one the newest again:

```sh
gh release edit <last good tag> --latest
```

Apps that haven't updated are then no longer offered it. Apps that already have stay on it, so follow with a fixed patch
release. Don't delete the bad release or its tag, and don't reuse its number.
