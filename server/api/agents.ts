// The agents' routes (shared/api/agents.ts).
import { implement, streamToAsyncIteratorObject } from '@orpc/server';
import { agents as contract } from '../../shared/api/agents.ts';
import * as store from '../store.ts';
import { agents, chats, workflows, log, emit } from '../store.ts';
import { clearWork, openGoal } from '../briefs.ts';
import { cleanAttachments } from '../uploads.ts';
import { queuedText } from '../../shared/queue.ts';
import * as engines from '../engines/index.ts';
import * as tools from '../tools.ts';
import * as programs from '../programs.ts';
import * as library from '../library.ts';
import * as commands from '../commands.ts';
import * as kb from '../knowledge.ts';
import * as teams from '../teams.ts';
import { streamRun } from '../uistream.ts';
import { withPreview } from '../eve/preview.ts';
import { exists, openWithShell } from '../util.ts';
import { copyToolImages } from '../toolimages.ts';
import * as terminals from '../terminals.ts';
import {
  answerAgain,
  branchAt,
  forkInfo,
  forkItems,
  forkTitle,
  freshAgain,
  showVersion,
  yourMessage,
} from '../chatversions.ts';
import { refuse, refusing } from './refuse.ts';
import * as pictures from '../agentpicture.ts';
import { said, saidSomething } from './said.ts';
import type { Agent, Chat } from '../../shared/types.ts';

const os = implement(contract);

const agentOf = (id: string): Agent => agents.get(id) || refuse('That agent is unavailable.', 404);
const chatOf = (id: string, chatId: string): Chat => chats.get(id, chatId) || refuse('That chat is unavailable.', 404);
/** The copy a run is writing of one of the agent's chats, if one is going (never another agent's chat). */
const liveOf = (agentId: string, chatId: string): Chat | null => {
  const live = engines.liveChat(chatId);
  return live?.agentId === agentId ? live : null;
};

/** /queue: a message that goes once the agent is done in this chat (now, if it isn't working). */
function queueIn(a: Agent, c: Chat, text: string, attachments: string[]) {
  if (!text && !attachments.length) return refuse('Write the message after /queue.');
  return engines.queueMessage(a, c, text, attachments);
}

/** A chat whose history is about to change (an edit, an answer asked for again, another version shown): one of the
 *  agent's own, with nothing running in it. */
function idleChat(a: Agent, chatId: string): Chat {
  const c = chatOf(a.id, chatId);
  if (c.teamId) return refuse('This is the agent’s part of a team chat. Change messages in the team chat instead.');
  if (engines.chatRunId(a.id, c.id))
    return refuse(`${a.name} is working in this chat. Stop it or wait until it is done, then try again.`, 409);
  return c;
}

/** Waits for a terminal carrying on the chat's conversation to hand back what was said there (see handBack), then
 *  checks the chat is still idle. What it said is saved before the wait: a run that starts meanwhile (a /loop turn,
 *  a queued message) reads the chat with it, and it isn't lost when this then refuses. */
async function handedBack(a: Agent, c: Chat): Promise<void> {
  const handing = engines.handBack(c);
  if (!handing) return;
  chats.save(c);
  await handing;
  if (engines.chatRunId(a.id, c.id))
    refuse(`${a.name} started working in this chat. Stop it or wait until it is done, then try again.`, 409);
}

/** Your message at `at` changed (edit) or asked again (regenerate): the chat from there on is kept as a version, the
 *  agent's memory starts over from what is left, and what to send now. */
async function rewrite(
  a: Agent,
  c: Chat,
  input: { edit?: number; regenerate?: number; steer?: boolean },
  typed: { text: string; attachments: string[] },
): Promise<{ text: string; attachments: string[]; fresh: boolean }> {
  if (input.steer === true) return refuse('A changed message can’t go in while the agent works.');
  if (input.edit != null && input.regenerate != null) return refuse('Change a message or ask again, not both.');
  const at = (input.edit ?? input.regenerate)!;
  const said = yourMessage(c, at);
  if (!said)
    return refuse(
      input.edit != null
        ? 'Only your own messages can be changed.'
        : 'Only the answer to one of your own messages can be asked for again.',
    );
  const going = input.edit != null ? typed : { text: said.text, attachments: cleanAttachments(said.attachments) };
  if (!going.text && !going.attachments.length)
    return refuse('That message’s files are gone. Change the message to ask again.');
  await handedBack(a, c);
  // (worked out before the Clear memory goes with the version put away)
  const fresh = freshAgain(c, at);
  if (input.edit != null) branchAt(c, at, 'edit');
  else answerAgain(c, at);
  engines.rewound(c);
  return { ...going, fresh };
}

/** Deletes an agent: its sessions end, and it comes off every team it was on. */
export function deleteAgent(gone: Agent): void {
  const id = gone.id;
  engines.retireAgentSessions(id);
  agents.remove(id);
  pictures.setAsidePicture(id);
  log('agent', `Deleted agent ${gone.name}`, { agentId: id });
  for (const wf of workflows.list()) {
    const steps = (wf.steps || []).filter((s) => !(s.type === 'agent' && s.agentId === id));
    const members = teams.normalize({ ...wf }).members; // without the deleted agent (old step lists too)
    if (steps.length !== (wf.steps || []).length || members.length !== (wf.members || []).length)
      workflows.save({ ...wf, steps, members, lead: wf.lead === id ? null : wf.lead });
  }
}

// A page's text, from a link: the HTML's tags and scripts taken out.
const pageText = (text: string, type: string) =>
  /html/.test(type)
    ? text
        .replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/gi, '')
        .replace(/<[^>]+>/g, ' ')
        .replace(/\s+\n/g, '\n')
        .replace(/[ \t]+/g, ' ')
    : text;

export const agentsRouter = os.router({
  list: os.list.handler(() => agents.list()),
  create: os.create.handler(({ input }) => library.newAgent(input)),
  get: os.get.handler(({ input }) => {
    const a = agentOf(input.id);
    return {
      ...a,
      knowledgeFiles: kb.knowledgeFiles(a).map(({ label, size, own }) => ({ label, size, own })),
      workspacePath: tools.workspaceOf(a),
      tools: tools.toolsForAgent(a).map((t) => t.name),
    };
  }),
  change: os.change.handler(({ input: { id, ...patch } }) => {
    const a = agentOf(id);
    if (patch.engine && patch.engine !== a.engine) engines.retireAgentSessions(id);
    return agents.save({ ...a, ...patch });
  }),
  remove: os.remove.handler(({ input }) => {
    deleteAgent(agentOf(input.id));
    return { ok: true as const };
  }),
  duplicate: os.duplicate.handler(({ input }) => {
    const a = agentOf(input.id);
    const { id: _id, createdAt: _c, updatedAt: _u, ...rest } = a;
    return pictures.copyPicture(a, library.newAgent({ ...rest, name: `${rest.name} (copy)` }));
  }),
  setPicture: os.setPicture.handler(({ input }) => {
    agentOf(input.id);
    return refusing(() => pictures.setPicture(input.id, input.name, input.data));
  }),
  removePicture: os.removePicture.handler(({ input }) => {
    agentOf(input.id);
    return pictures.removePicture(input.id);
  }),
  exportClaude: os.exportClaude.handler(({ input }) => ({ file: library.exportToClaude(agentOf(input.id)) })),
  openWorkspace: os.openWorkspace.handler(async ({ input }) => {
    const dir = tools.workspaceOf(agentOf(input.id));
    if (input.app === 'vscode') return { message: await programs.launchProgram('vscode', { file: dir }) };
    openWithShell(dir);
    return { ok: true as const };
  }),
  commands: os.commands.handler(({ input }) => commands.harnessCommands(agentOf(input.id).id)),
  chats: {
    // (the run is listened to from the moment it starts, so nothing it says is missed)
    stream: os.chats.stream.handler(async ({ input }) => {
      const a = agentOf(input.id);
      const again = input.edit != null || input.regenerate != null;
      const c = again ? idleChat(a, input.chatId) : chatOf(input.id, input.chatId);
      const typed = input.regenerate != null ? said(input) : saidSomething(input);
      const { text, attachments, fresh } = again ? await rewrite(a, c, input, typed) : { ...typed, fresh: false };
      const { runId, steerId } =
        input.steer === true
          ? await engines.steerChat(a, c, text, { attachments })
          : { ...engines.startRun(a, c, text, { attachments, ...(fresh ? { fresh } : {}) }), steerId: undefined };
      // a new run (now, or once the one before it stopped) shows what it said before this stream listened; a
      // message that joined the turn going on doesn't replay it: the view shows that turn already
      const turn = steerId
        ? {}
        : { turn: (started: string) => withPreview(engines.liveChat(c.id)?.items ?? [], started) };
      return streamToAsyncIteratorObject(
        streamRun({
          chatId: c.id,
          runId,
          waiting: `Waiting for ${a.name} to stop…`,
          ...(steerId ? { ownSteer: steerId } : {}),
          ...turn,
          live: engines.runActive,
        }),
      );
    }),
    reconnect: os.chats.reconnect.handler(({ input: { id, chatId } }) => {
      const runId = engines.chatRunId(id, chatId);
      return runId
        ? streamToAsyncIteratorObject(
            streamRun({
              chatId,
              runId,
              turn: (started) => withPreview(engines.liveChat(chatId)?.items ?? [], started),
            }),
          )
        : null;
    }),
    list: os.chats.list.handler(({ input }) => chats.list(input.id)),
    create: os.chats.create.handler(({ input }) => chats.create(agentOf(input.id).id)),
    get: os.chats.get.handler(({ input: { id, chatId } }) => {
      // (the other versions stay on the server: the page shows where they are and how many)
      const { forks: _forks, ...chat } = chatOf(id, chatId);
      return {
        ...chat,
        versions: forkInfo({ items: chat.items, forks: _forks }),
        queued: engines.queuedMessages(chatId),
        loop: engines.loopOf(chatId),
        goal: openGoal('agent', id, chatId),
      };
    }),
    version: os.chats.version.handler(async ({ input: { id, chatId, at, kind, version } }) => {
      const a = agentOf(id);
      const c = idleChat(a, chatId);
      // (checked before the terminal hands back: a refusal then would lose what it said)
      refusing(() => showVersion(structuredClone(c), at, kind, version));
      await handedBack(a, c);
      if (showVersion(c, at, kind, version)) {
        engines.rewound(c);
        chats.save(c);
        emit('chat-note', { agentId: a.id, chatId: c.id, projectId: store.activeProject().id });
      }
      return { ok: true as const };
    }),
    fork: os.chats.fork.handler(({ input: { id, chatId, upto } }) => {
      const a = agentOf(id);
      // (what was said in a terminal carrying on the chat goes with it too; the terminal keeps going)
      terminals.syncChatTerminal(a.id, chatId);
      const live = liveOf(a.id, chatId);
      const c = live || chatOf(id, chatId);
      // (a turn still going isn't copied: only what is finished)
      const turn = live ? c.items.findLastIndex((i) => i.type === 'user') : -1;
      const end = turn >= 0 ? Math.min(turn, upto ?? turn) : upto;
      const items = forkItems(c, end);
      if (!items.some((i) => i.type === 'user' || i.type === 'assistant'))
        return refuse('There is nothing to fork yet. Send a message first.');
      const made = chats.create(a.id, forkTitle(c.title));
      made.items = copyToolImages(a.id, c.id, made.id, items);
      log('agent', `Forked chat “${c.title}” of ${a.name}`, { agentId: a.id, chatId: made.id });
      return chats.save(made);
    }),
    remove: os.chats.remove.handler(({ input: { id, chatId } }) => {
      engines.forgetChat(chatId);
      clearWork('agent', id, chatId);
      chats.remove(id, chatId);
      return { ok: true as const };
    }),
    change: os.chats.change.handler(({ input: { id, chatId, title, reset } }) => {
      // While a run is going, change the copy it is writing so the edit sticks.
      const c = liveOf(id, chatId) || chatOf(id, chatId);
      // (the agent's chats list leaves out chats named so: older team chats are only marked by it)
      if (title && !c.teamId && /^Team: /.test(title))
        return refuse('Names starting with “Team: ” are kept for team chats. Pick another name.');
      if (title) c.title = title.slice(0, 120);
      if (reset) engines.resetMemory(c);
      // (the other versions stay on the server, as with get)
      const { forks: _forks, ...saved } = chats.save(c);
      return saved;
    }),
    send: os.chats.send.handler(({ input }) => {
      const a = agentOf(input.id);
      const c = chatOf(input.id, input.chatId);
      const { text, attachments } = saidSomething(input);
      // "/queue …" waits until the agent is done here (or goes now)
      const queued = queuedText(text);
      if (queued != null) return queueIn(a, c, queued, attachments);
      return { runId: engines.startRun(a, c, text, { attachments }).runId };
    }),
    queue: os.chats.queue.handler(({ input }) => {
      const { text, attachments } = said(input);
      return queueIn(agentOf(input.id), chatOf(input.id, input.chatId), text, attachments);
    }),
    unqueue: os.chats.unqueue.handler(({ input }) => ({ unqueued: engines.unqueue(input.chatId, input.queueId) })),
    editQueued: os.chats.editQueued.handler(({ input }) => ({
      queued: engines.editQueued(input.chatId, input.queueId, input.text),
    })),
    orderQueue: os.chats.orderQueue.handler(({ input }) => ({ queued: engines.orderQueued(input.chatId, input.ids) })),
    resend: os.chats.resend.handler(({ input }) => commands.resendInChat(input.id, input.chatId)),
    resume: os.chats.resume.handler(({ input }) => commands.resumeInChat(input.id, input.chatId)),
    loop: os.chats.loop.handler(({ input }) =>
      commands.loopInChat(input.id, input.chatId, input.text ?? '', cleanAttachments(input.attachments)),
    ),
    stopLoop: os.chats.stopLoop.handler(({ input }) => ({ ok: engines.stopLoop(input.chatId, 'Loop stopped.') })),
    learn: os.chats.learn.handler(({ input }) => {
      const { text, attachments } = said(input);
      return commands.learnInChat(input.id, input.chatId, text.slice(0, 4000), attachments);
    }),
    goal: os.chats.goal.handler(({ input }) =>
      commands.goalInChat(input.id, input.chatId, input.text.trim().slice(0, 4000)),
    ),
    clearGoal: os.chats.clearGoal.handler(({ input }) => commands.goalInChat(input.id, input.chatId, 'clear')),
    memory: os.chats.memory.handler(({ input }) => engines.memoryOf(agentOf(input.id), input.chatId)),
    stop: os.chats.stop.handler(({ input: { chatId } }) => {
      // the /queue messages come back to you (they'd otherwise start as soon as it stopped); a loop ends
      const unqueued = engines.unqueue(chatId);
      engines.stopLoop(chatId, 'Loop stopped.');
      engines.stopChat(chatId);
      return { ok: true as const, unqueued };
    }),
  },
  knowledge: {
    add: os.knowledge.add.handler(async ({ input: { id, folder, url, name, content } }) => {
      const a = agentOf(id);
      if (folder) {
        if (!exists(folder)) return refuse(`${folder} does not exist.`);
        agents.save({ ...a, knowledge: { folders: [...new Set([...(a.knowledge?.folders || []), folder])] } });
        return { ok: true as const };
      }
      if (url) {
        // (the download takes a while: the file goes to this project's agent, whichever project is open by then)
        return store.withProject(store.activeProject(), async () => {
          const res = await fetch(url, { signal: AbortSignal.timeout(30000) });
          // (an error page is not the page: it never replaces a good copy saved before)
          if (!res.ok)
            return refuse(
              `${url} answered ${res.status}${res.statusText ? ` ${res.statusText}` : ''}. Nothing was saved.`,
              502,
            );
          const text = await res.text();
          const file = name || new URL(url).hostname + new URL(url).pathname.replace(/\W+/g, '_') + '.md';
          return {
            file: kb.addKnowledgeFile(
              id,
              file,
              `Source: ${url}\n\n${pageText(text, res.headers.get('content-type') || '')}`,
            ),
          };
        });
      }
      return { file: kb.addKnowledgeFile(id, name, content || '') };
    }),
    remove: os.knowledge.remove.handler(
      ({
        input: {
          params: { id },
          query: { folder, label },
        },
      }) => {
        const a = agentOf(id);
        if (folder)
          agents.save({ ...a, knowledge: { folders: (a.knowledge?.folders || []).filter((f) => f !== folder) } });
        else if (label) kb.removeKnowledgeFile(id, label);
        else return refuse('Say which file or folder to remove.');
        return { ok: true as const };
      },
    ),
  },
});
