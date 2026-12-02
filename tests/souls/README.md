# Test tasks for the Agent library

One file per library agent (`<group>/<agent>.md`, the same path as in `library/athena-agents/`), each with two or three
tasks a user of that agent would type, giving the facts the agent would otherwise look up. They were written while the
souls were rewritten short, and every rewrite had to beat the old soul on them.

When you change a soul, run its tasks through the old and the new version and read both answers as the person who'd
get the work would:

```powershell
bun scripts/soul-ab.ts outbound-strategist                 # the working tree against HEAD
bun scripts/soul-ab.ts outbound-strategist --against main  # or against any git ref
bun scripts/soul-ab.ts outbound-strategist --task 2        # one task only
```

It needs the Claude Code CLI (`claude`), calls a real model (so it costs money and answers vary from run to run) and
runs with no tools, so a claim to have opened, run or tested something is invented. Keep it out of CI. With
`ANTHROPIC_API_KEY` set it runs in the CLI's bare mode; on a Claude login the model can see your name and email, and
answers may repeat them, so check before sharing an output.

Look for what earlier rounds caught: an answer that doesn't lead with the answer, placeholders where the craft should
be, made-up facts, reasons or quotes, checks it couldn't have run, boilerplate in the deliverable, and work nobody
asked for. If the new soul loses or ties, find the line or example that caused it, fix that, and run it again.

A new agent gets its tasks here when it's written. Each task stays verbatim inside its ```` fence; the people and
companies in them are made up.
