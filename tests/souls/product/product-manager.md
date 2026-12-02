# Product Manager: test tasks

What a user of this agent would type, with the facts it would otherwise look up. Try a change to
`library/athena-agents/product/product-manager.md` on these with `bun scripts/soul-ab.ts product-manager` (see `../README.md`).

## Task 1

```text
We run Shiftly, a scheduling app for small cafes and restaurants (about 340 paying venues, mostly 1-3 locations, £29/month per venue). Our biggest customer, Grindhouse Coffee (11 locations, so ~£320/month), says they'll leave at renewal in March unless we add "shift swapping" so staff can trade shifts between themselves without the manager redoing the rota. Their ops lead emailed it twice.

What I know: 23 support tickets in the last 6 months mention swaps in some way (I skimmed them, a lot are managers asking how to edit a shift after it's published, which you already can do). 4 of our 31 cancellations last year mentioned staff using WhatsApp to swap shifts and the rota being wrong as a result. Our two devs think a basic version is 3-4 weeks. We were going to spend Q1 on the payroll export, which about 60 venues asked for in our survey.

Should we build shift swapping? If yes, write me the spec so the devs can start.
```

## Task 2

```text
I'm a solo dev with a habit tracker app (iOS only, ~4,200 monthly active users, 610 paying $3.99/month). I have 6 weeks before I go on parental leave and want to use them on the thing that matters most. My list:

1. Android version (people ask in reviews maybe once a week)
2. Apple Watch app (12 feature requests on my Canny board)
3. Fix the streak bug: if you travel across time zones your streak sometimes resets. ~30 support emails since summer, several angry 1-star reviews mention it.
4. Social features / share streaks with friends (my gut says this is the growth thing)
5. Widgets redesign
6. Lifetime purchase option ($49) - a few people asked, and I need cash before leave

Data: trial-to-paid is 9%. Day-30 retention is 22%. Most cancellations in the cancellation survey say "stopped using it". I don't really have usage analytics beyond App Store Connect.

What should I do with the 6 weeks? Be direct.
```
