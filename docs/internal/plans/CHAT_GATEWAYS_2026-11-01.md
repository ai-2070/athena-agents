# Chat gateways

_Plan, 1 November 2026; rebuilt 19 November 2026. Telegram, Slack and Discord bots that bring messages to the Brain, a
team or an agent of one project and answer in the same chat. The user guide is
[Chat gateways](../../guide.md#chat-gateways-telegram-slack-and-discord)._

## The rebuild

The first version (2–17 November) grew to about 18,000 lines of server and page code and 31,000 lines of tests:
a Chat SDK state adapter with kernel-held ownership ports, an inbox journal with operation IDs and reconciliation,
album grouping, per-transfer inode proofs, quota reservations, removed-instance retirement with 24-hour scratch
cleanup, Outbox delivery revisions, and a WhatsApp relay on Cloudflare. It never left a hidden Settings tab and was
never tried with a real account. It was replaced by the small version below; WhatsApp was dropped (it needs a public
endpoint, so a relay, which a local login-free app shouldn't need). It can come back on this base.

Kept from the first version: private conversations (`server/private-conversations.ts`, now shared with Tasks board
tasks), the Brain/team/agent entry points that take a conversation ID, and the sender rules below.

## How it works

- `server/gateways/store.ts`: instances (`chat-gateways`, global; each names its project and who answers), tokens
  (`gateway-secrets.json`, never sent to the page), and per instance `gateway-runtime/<id>/` with its messages (last
  200 finished ones kept), the chats it has talked in (for the Outbox) and Telegram's next update.
- `telegram.ts`, `slack.ts`, `discord.ts`: each app through its own API, no SDK. Telegram long polling; Slack Socket
  Mode; the Discord Gateway with heartbeats and resume. Nothing listens for the outside world. Each hands messages on
  in order (a name lookup never lets a later one overtake an earlier one).
- `supervisor.ts`: keeps every enabled instance connected (backoff; a wrong token or missing permission stops it with
  what to change until Reconnect), checks who may talk to it, saves each message before anything is done with it,
  saves its files into the project's uploads, runs it, and sends the answer as a reply, split to the app's limit,
  then the files the agent chose. One message at a time per chat and per conversation (chats can share one after
  `/resume`, across gateways too), three per instance.
- `run.ts`: the message goes to the target where the chat talks now (`GatewaySession` on the chat): its private
  conversation (`gw-<instance>-<hash of chat>`, another one after `/new`), another gateway chat's, an agent chat of the
  app, or the Brain's or team's chat in the app. The gateway waits for the finished answer: an agent's chat quiet
  (helpers and background work done), a team quiet, or the Brain's answer and then the work it handed on. A brief's
  summary wins when there is one.
- `commands.ts`: `/help`, `/status`, `/new`, `/resume [id]`, `/needs`, `/allow`, `/always`, `/deny`, `/answer` (or
  `!word`: Slack keeps `/word` for its own commands). Commands are saved like messages (`command: true`, so a platform's
  duplicate is taken once) but answered at once, also while the chat's last message still runs: an `/allow` must not
  wait behind the message whose agent waits for it. Commands of one chat run one after another, in order. `/help`,
  `/status`, `/new` and `/needs` with words after them are messages for the agents ("/new idea: …"), and so is a
  Telegram command for another bot. One that fails tells the person why, once.
- `sessions.ts`: what `/resume` offers and Settings › Gateways › Chats shows: every conversation of the gateway's own
  Brain, team or agent in its project, from the app and from every gateway. Ids are the chat or thread ids the app
  uses and the `gw-…` conversation ids; the last 8 characters are enough when only one ends that way. A past Brain or
  team conversation is opened in the app when resumed (the app has one open conversation each), never while the
  Brain or team still works in the open one (that work would stop); after that the chat follows whichever is open
  there, as a message typed in the app would. Changing an instance's project or who answers clears every chat's
  session (a chat of the app is an agent's; `run.ts` also refuses a session that doesn't fit the target). The chats
  list keeps the newest 100, plus the home chat and up to 100 older ones with a session; a home chat that is gone
  anyway is let go on the next save instead of refusing it.
- `needs.ts`: with **Send what needs you** on, permission requests and `ask_user` questions go to the gateway chats
  talking in the conversation the work came from (the run's chat, else its owner's, else the team), or else to the
  home chat, each once, with a short code (written `!allow` on Slack). `gateway-runtime/<id>/needs.json` keeps the
  codes while their items wait, also after the chat moved on (`/new`, `/resume`); what nobody waits on any more is
  dropped. Sent after each `approvals`, `questions` or gateway chat change, and again a minute after a send failed.

## Rules

- Telegram answers only listed user IDs (anyone can find a bot): an empty list means nobody. Slack direct messages:
  everyone in the workspace unless there is a list. Discord direct messages need the list (anyone sharing a server
  could write). In groups and channels: only when mentioned or replied to, and only in listed channels
  (Telegram groups: any group, but only listed users). Ignored people and channels are shown in Settings to let in.
- Restart safety without a journal: a message is saved before work starts. One that was being worked on when Athena
  stopped becomes failed, never re-run by itself. Retry keeps saved files, the answer and the parts that arrived
  (`sentParts`), so nothing reaches the chat twice. Telegram's offset moves only after the message is saved.
- The person gets one short note when a message fails before any of the answer arrived.
- `send_gateway_files` is high risk (files leave the dashboard) and takes only finished files in the agent's workspace
  or the project uploads, the checks `boardfiles.ts` `finishedFile()` makes for Tasks board files.
- Outbox: `gateway_draft` saves a draft; you choose the chat (one the bot has talked in) and approve. No tool sends to
  a chat app by itself.
- `/resume` reaches only the gateway's own project and its own Brain, team or agent (the app's chats with them and
  every gateway's together). Team sessions of members and Tasks board task chats belong to the team and the task: not
  offered. Resuming, `/resume`'s list and deciding need the sender on the user list: a Slack or Discord bot can be
  open to a whole workspace or channel, and these reach your own chats and your approvals. `/new`, `/status` and
  `/help` don't.
- What needs you is off by default (what an agent asks about leaves the dashboard). Codes resolve only for what that
  gateway sent. A resumed app chat runs with the app chat's tools (no gateway limits), and `send_gateway_files` stays
  for the gateway's own conversations.

## Decisions

Athena is single-tenant: one person, on their own computer. A bot's user list is that person (and whoever they trust
as much), not a set of tenants to keep apart. Two consequences were weighed in review and kept on purpose:

- **A resumed chat is open to everyone the bot listens to in it.** The user list is checked when a chat switches
  (`/resume`), not for each message after. In a group or channel the bot answers (a Discord channel, a Slack thread,
  a Telegram group), anyone it listens to there then talks in the resumed conversation: one of your chats in Athena,
  with its history and the app chat's tools. Checking every message would make a resumed channel stop answering
  people the bot answered a moment before, and the one who resumed chose that chat. The guide says to resume from
  direct messages or chats you trust.
- **`/resume` lists every gateway chat's conversation in the project**, other people's on the list included ("Phone ·
  Ann"). Everyone on a user list is trusted like you, and going on from another device or app is the point. A bot
  shared by people who must not read each other's conversations needs a bot each, or none.

## Not done

- Not yet tried with real accounts on each app (the tests fake the APIs and sockets).
- Answers go as plain text: Markdown shows as written on Telegram and Slack (Discord renders it).
- Missed Discord messages while disconnected are lost when the session can't resume; Slack redelivers unacknowledged
  events only while connected.
