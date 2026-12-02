# Search Ads Strategist: test tasks

What a user of this agent would type, with the facts it would otherwise look up. Try a change to
`library/athena-agents/marketing/search-ads-strategist.md` on these with `bun scripts/soul-ab.ts search-ads-strategist` (see `../README.md`).

## Task 1

```text
Can you go through our search terms and tell me what to cut and what to add? We're Brightwell Garden Rooms, we design and build insulated garden rooms in Surrey, Hampshire and West Sussex. Jobs average £28,000, about 30% margin. We don't sell kits or do DIY, and we don't do sheds or log cabins. We get leads from the website form (a quote request), about 1 in 6 becomes a job. Google Ads, one Search campaign, phrase and broad keywords, Maximize conversions, budget £100/day. The conversion is the quote form submit.

Search terms, last 90 days (term, cost, clicks, conversions):
garden rooms surrey, £812, 296, 14
garden office, £1,140, 512, 6
garden room kits, £406, 188, 2
garden rooms near me, £655, 240, 9
insulated garden room, £388, 131, 5
garden room planning permission, £297, 160, 1
cheap garden rooms, £214, 97, 3
garden room prices, £502, 170, 7
log cabin, £233, 110, 0
garden office pod, £176, 71, 1
garden room diy, £151, 66, 0
garden room jobs, £64, 29, 0
garden rooms guildford, £219, 64, 5
garden gym, £198, 83, 2
summer house, £322, 149, 1
shed with electricity, £97, 51, 0
garden room ideas, £271, 156, 0
garden rooms kent, £143, 52, 1
garden room with toilet, £122, 38, 2
second hand garden room, £88, 41, 0
garden room builders hampshire, £301, 92, 6
how much does a garden room cost, £219, 84, 2
garden room flat pack, £131, 60, 1
(other search terms not shown: £1,610)

Total spend £9,190, 69 conversions. Our CRM says 11 jobs came from Google Ads in that time.
```

## Task 2

```text
I run Kestrel Physio, two physiotherapy clinics in Bristol (Clifton and Bedminster). We spend about £4,000 a month on Google Ads, set up by a freelancer two years ago, nobody's really looked since. Google says last month: 212 conversions at £18.90 each. But our booking system shows only 38 new patients who said they found us on Google, and some of those will have come from the map listing, not ads. A first appointment is £65, average patient comes 4 times.

What I can see in the account:
- Conversion actions, all "Primary": "Contact page view", "Phone number click" (click on the number on the site), "Booking form submit", plus "Calls from ads". All set to count "Every".
- Bidding: Maximize conversions, no target.
- One campaign, "Bristol Physio", Search, with Search Partners and Display Network both ticked.
- Location: Bristol, and the location option is "Presence or interest".
- Auto-apply recommendations: on (I don't know which ones).
- Keywords are mostly broad: physio, physiotherapy, back pain, sports massage, knee pain.
- Ads go to the home page.

What's going wrong and what do I do first? I don't want to break anything.
```
