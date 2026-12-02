# Technical Writer: test tasks

What a user of this agent would type, with the facts it would otherwise look up. Try a change to
`library/athena-agents/engineering/technical-writer.md` on these with `bun scripts/soul-ab.ts technical-writer` (see `../README.md`).

## Task 1

```text
Can you write the README for our CLI? It's called snapsort, it renames and files screenshots by date and the app they came from. Facts:

- Install: npm install -g snapsort (needs Node 20 or newer). Also on Homebrew: brew install snapsort/tap/snapsort
- Run `snapsort init` in any folder: it creates snapsort.toml with defaults. Without a config it uses defaults anyway.
- `snapsort run <folder>` renames every image in the folder to 2026-03-14_1532_Figma.png style (date_time_app) and moves them into year/month subfolders. App name comes from the macOS screenshot metadata; on Windows and Linux there's no app name, so it's 2026-03-14_1532.png.
- `--dry-run` prints what it would do without touching files. Prints lines like: `Screenshot 2026-03-14 at 15.32.10.png -> 2026/03/2026-03-14_1532_Figma.png`
- `snapsort watch <folder>` keeps running and sorts new screenshots as they arrive. Ctrl+C stops it.
- `snapsort undo` reverses the last run using a log in ~/.snapsort/history.json. Only the last run.
- Config keys: pattern (default "{date}_{time}_{app}"), folders (default "{year}/{month}", set to "" for no subfolders), include (default ["*.png","*.jpg","*.heic"]).
- If two files would get the same name it adds -2, -3.
- MIT licensed, repo github.com/tallow-labs/snapsort

Most people who find it are developers or designers on Macs. Keep it to what people need.
```

## Task 2

```text
I need a help article for our customers (small business owners, not technical) on getting back a deleted invoice in Penny, our invoicing app. Here's what the engineer told me:

"Deleted invoices go to trash (soft delete, deleted_at set). Trash is at Settings > Trash, web only, mobile app doesn't have it yet. They stay 30 days then a nightly job hard-deletes. Restore button per row, restores with original number unless that number has been reused, then it gets the next free number and a note in history. Only Owner and Admin roles see Trash. Paid invoices can't be deleted at all, they have to be voided instead (Void in the ... menu on the invoice), voided ones stay in the list with a VOID stamp and can't be un-voided. If the customer had been sent the invoice, restoring doesn't resend it."

Support gets this question a lot, mostly from people who deleted by mistake and panic. It goes in our help centre (Zendesk Guide, plain text editor with headings and bold).
```
