# Executive Summary Writer: test tasks

What a user of this agent would type, with the facts it would otherwise look up. Try a change to
`library/athena-agents/research/executive-summary-writer.md` on these with `bun scripts/soul-ab.ts executive-summary-writer` (see `../README.md`).

## Task 1

```text
My director (Helen Okafor, Director of Customer Operations) has to decide at Thursday's leadership meeting whether we keep the outsourced overnight support team after the trial or bring it back in-house. She asked me for a one-page summary of the trial review. The review is 30 pages; here are the bits I think matter, copied out:

From the review (Brightdesk Overnight Support Trial – Final Review, v2, 24 Nov, written by our ops analyst Sunil Mehta):
- Trial ran 1 Aug to 31 Oct, overnight 10pm–7am, handled by Talvo (outsourcing vendor) instead of our own night shift of 4 agents.
- Cost: Talvo charged £21,500/month. Our in-house night shift cost £26,800/month fully loaded (salary, night premium, management).
- Median first response time overnight: 38 min in-house (May–July) vs 11 min Talvo (Aug–Oct).
- Customer satisfaction (CSAT) on overnight tickets: 89% in-house vs 81% Talvo. Section 4 says the drop is "concentrated in billing and account-access tickets, where Talvo agents can't issue refunds or reset 2FA and must escalate to the morning team".
- Escalations to morning team: 6% of overnight tickets in-house vs 27% with Talvo. Morning team lead (Grace Lin) says in the appendix: "We start every day with 40-60 Talvo handovers. My team's own first response times in the morning have gone from 25 min to 70 min. Nobody counted that in the cost."
- Executive summary on page 2 says "Talvo delivered a 59% cost and speed improvement with broadly stable satisfaction." (I don't really know where 59% comes from.)
- Section 6: Talvo's contract renewal from 1 Jan is £24,900/month (they say the trial price was introductory). Notice period to end it is 30 days; renewal decision needed by 1 December.
- Section 7, recommendations by Sunil: renew with Talvo for 12 months and give Talvo agents refund permissions up to £100.
- Security team's note in appendix C: they have NOT approved giving Talvo agents 2FA reset rights, and say approval would take "at least 8 weeks" with an audit of Talvo.
- Two of the original four night agents were moved to day shift; two left the company. Rehiring would take "6-10 weeks" according to HR.

Helen reads everything on her phone between meetings. Can you write it?
```

## Task 2

```text
My boss Marco (founder/CEO, we're a 25-person company making a scheduling app for physio clinics) is back from two weeks off tomorrow. He asked me to catch him up on the Apex Health deal thread so he doesn't have to read 60 messages. Here's what happened, in order:

- 10 Nov: Apex Health (chain of 38 clinics, would be our biggest customer, ~£96k/yr) sent their security questionnaire. Priya (our CTO) said she'd do it by 17 Nov.
- 12 Nov: Apex's procurement (Daniel Shaw) said they want a signed contract before 15 Dec because their budget year ends then; otherwise "it goes into next year's planning cycle, likely Q2".
- 14 Nov: Lewis (our sales lead) agreed on a call to a 15% discount if they sign 3 years. Not written down anywhere except Lewis's notes. Marco's pricing rule is max 10% without his approval.
- 18 Nov: Priya submitted the questionnaire, a day late. Apex security came back 21 Nov with 2 issues: they require SSO via Azure AD (we only support Google SSO), and they want data stored in the UK (we're on AWS eu-west-1, Ireland).
- 22 Nov: Priya estimated Azure AD SSO at 3 weeks of work for one engineer. UK data region she said is "a bigger thing, 6-8 weeks, maybe more, need to check backups and our email provider".
- 24 Nov: Lewis asked Apex whether UK hosting is a hard requirement. Daniel said "it's in our policy but our DPO may accept Ireland with the right DPA wording, I'll check". No answer yet.
- 25 Nov: Apex legal sent contract redlines: they want unlimited liability for data breaches (our standard is 12 months' fees cap) and a 60-day termination for convenience.
- 26 Nov: our lawyer (external, Fiona) said she can respond to redlines by 3 Dec, cost ~£2,500.
- 27 Nov: Lewis told Apex we'd "have SSO ready by mid-December". Priya hadn't agreed to that and she's annoyed, the engineer she'd use is on the payments release due 12 Dec.
- 28 Nov: Daniel emailed: their clinic managers trialled it and loved it, "the regional ops director is pushing for it".
- Today (2 Dec): nothing new from Apex on the UK data question.

Marco needs to know what he needs to do. Can you write the catch-up?
```
