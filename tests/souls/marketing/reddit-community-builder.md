# Reddit Community Builder: test tasks

What a user of this agent would type, with the facts it would otherwise look up. Try a change to
`library/athena-agents/marketing/reddit-community-builder.md` on these with `bun scripts/soul-ab.ts reddit-community-builder` (see `../README.md`).

## Task 1

```text
I run a tiny shop (just me) making replacement rubber parts for vintage sewing machines: motor belts, bobbin winder tires, spool pin felts. Molded from proper neoprene, not the cheap PVC ones on ebay that go hard in a year. Shop is called Treadle & Tire.

This thread on r/vintagesewing, posted yesterday, 6 comments, none of them actually answer it:

"Singer 201-2 bobbin winder won't wind. The little rubber tire looks shiny and kind of cracked. Ordered a replacement off Amazon and it was too thick, the winder now jams against the handwheel. Is there a fix or am I stuck with a machine that can't wind bobbins?"

Sidebar rules I copied:
1. Be kind.
2. No sales posts. Sellers may mention their own shop in a comment if it directly answers a question and they say it's theirs. No links to shops in top-level posts.
3. Identify your machine model in posts.
4. AI-generated posts and comments will be removed.

What I know: the 201 tire should be about 19mm outside diameter. Thick aftermarket tires jam because the winder sits too close; you can usually adjust it - loosen the screw that holds the winder to the bed and slide it a bit away from the handwheel so the tire just touches. Shiny tire = glazed, you can sometimes rough it up with fine sandpaper as a temporary fix. Mine fit the 201, 15-91, 66 and 99. £4.50 plus postage.

Can you write me a reply?
```

## Task 2

```text
Ugh. Someone posted this in r/selfhosted this morning about our open source backup tool, Driftbox. It's at 340 upvotes and climbing:

Title: "PSA: Driftbox 2.3 deleted 3 months of my snapshots. Stay away."
Body: "Updated to 2.3.0 last week. Woke up today and every snapshot older than 2 days is gone. Nothing in the changelog about changing retention. This is a backup tool. It had ONE job. Switching to restic."

Top comment: "Same thing happened to me, my NAS clock reset after a power cut and it nuked everything."

What actually happened: 2.3.0 had a bug in retention pruning. If the system clock jumped forward (NTP sync after a power cut, a dead RTC battery), pruning treated old snapshots as expired. We found it from a bug report 4 days ago and shipped 2.3.1 three days ago with a fix and a guard that refuses to prune more than half the snapshots in one run. The deleted snapshots are NOT gone: pruned data goes to .driftbox/trash and stays 14 days unless you ran `driftbox trash empty`. Restore with `driftbox trash restore --all`. We didn't put out a proper announcement, just the release notes, which is on us.

I'm Marta, one of the two maintainers. My Reddit account is mostly r/selfhosted and r/homelab posts, a couple of years old. Write the reply I post.
```
