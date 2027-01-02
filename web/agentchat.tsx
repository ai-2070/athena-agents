// One agent's chat, for the floating chat window: its latest conversation as the AI SDK chat (web/chat,
// the small version): streaming replies, tools it uses (with images), file previews, approvals it waits
// on, and a composer with Stop. Its earlier chats open beside its tasks; the bar above starts a new one, opens its MEMORY.md or the full page.
// An agent whose program has a terminal screen of its own (Claude Code, Codex…) can switch the tab to it and back
// (Settings › Agent windows picks which one a tab opens on). The terminal is the agent's one on the Terminals page:
// it keeps running when the tab switches back or closes, and opening it again picks it up. A Claude Code agent's
// terminal carries on the chat's own conversation: what is said in either shows in the other (terminals.ts).
// React; renderAgentChat() puts it into the window's tab (plain DOM) and hands back focus and destroy.
import { StrictMode, Suspense, lazy, useEffect, useMemo, useRef, useState } from 'react';
import { createAppRoot } from './ui/root.tsx';
import { ENGINE_LABEL, attempt, state } from './core.ts';
import { rpcAt } from './client/rpc.ts';
import { projectAt } from './client/connection.ts';
import { modelChip, withEffort } from './models.tsx';
import { attachTray } from './attach.tsx';
import { memoryButton } from './memory.tsx';
import { DomNode, Icon, useAppState } from './ui/react.tsx';
import { useProjectAgents } from './projectagents.ts';
import { Button, ButtonLink } from './ui/button.tsx';
import type { ChatListItem } from './chatlist.tsx';
import type { ChatViewApi } from './chat/ChatView.tsx';
import { effortFor } from '../shared/effort.ts';
import type { Agent, Chat, ChatSummary, TerminalLaunch } from '../shared/types.ts';

// The conversation (and the AI SDK) loads only when a chat opens; the terminal (xterm) only when one is shown.
const ChatView = lazy(() => import('./chat/ChatView.tsx').then((m) => ({ default: m.ChatView })));
const XTerm = lazy(() => import('./terminalview.tsx').then((m) => ({ default: m.XTerm })));

/** The agent's program has a terminal screen of its own (API-model agents only chat in the dashboard). */
export const hasTui = (a: Pick<Agent, 'engine'> | null | undefined): boolean => !!a && a.engine !== 'eve';

/** The terminal started on another engine, model or effort than the agent has now (it changed since). Effort counts
 *  as its engine takes it: two levels the engine sends as the same one are no change. */
export const launchChanged = (
  launch: TerminalLaunch | undefined,
  a: Pick<Agent, 'engine' | 'model' | 'effort'> & Partial<Pick<Agent, 'provider'>>,
) =>
  !!launch &&
  (launch.engine !== a.engine ||
    launch.model !== (a.model || '') ||
    effortFor(launch.engine, launch.effort, a.provider) !== effortFor(a.engine, a.effort, a.provider));

// Terminals being started, by project, agent and the terminal they replace: two tabs (or React's second effect run)
// wait for the same one rather than starting two, and a restart never waits on a plain start instead.
const starting = new Map<string, Promise<string | null>>();

/** What renderAgentChat() hands back. */
export interface AgentChatApi {
  focus: () => void;
  destroy: () => void;
}

// A session the agent keeps for a team chat (marked by teamId; chats made before that only have the title).
export const isTeamSession = (c: ChatSummary): boolean => !!c.teamId || /^Team: /.test(c.title || '');

/** Focus asked for from outside (the window, when the tab opens), given once the message box is there.
 *  tui: the tab shows the agent's terminal now (focus goes there instead). */
interface FocusAsk {
  wanted: boolean;
  api: { current: ChatViewApi | null };
  tui: boolean;
}

/** The agent's own terminal, in the tab: its open one in its project, or a new one. onFail: it couldn't start. */
function AgentTerminal({
  agentId,
  agent,
  chatId,
  projectId,
  onFail,
  onOpen,
  edge,
}: {
  agentId: string;
  /** the chat shown in the tab: a Claude Code terminal carries on its conversation (its own terminal, not another) */
  chatId: string | null;
  /** the agent as it is now: a terminal started on other settings offers a restart on these */
  agent: Agent;
  projectId?: string;
  onFail: () => void;
  onOpen: (id: string | null) => void;
  edge: string;
}) {
  const d = useAppState();
  const at = projectAt(projectId);
  const project = projectId || d?.project?.id || '';
  const [id, setId] = useState<string | null>(null);
  // Start again: the agent's open terminal (another tab may have started one), or a new one in place of the one that
  // ended (`replaces`). Restart (`restart`): a new one in its place, even while the old one is still in the app state.
  const [fresh, setFresh] = useState<{ n: number; replaces?: string; restart?: boolean }>({ n: 0 });
  // the terminal was in the app state: once it is gone from there (closed on the Terminals page), it ended
  const seen = useRef(false);
  useEffect(() => {
    let live = true;
    seen.current = false;
    setId(null);
    const replaces = fresh.replaces;
    // (a Claude Code one carries on a chat's conversation: only that chat's own will do)
    const linked = agent.engine === 'claude-code';
    const open = fresh.restart
      ? null
      : state.data?.terminals?.find(
          (t) =>
            t.agentId === agentId &&
            !t.exited &&
            t.id !== replaces &&
            (linked ? t.chatId === chatId : true) &&
            (t.projectId || state.data?.project?.id) === project,
        );
    if (open) {
      setId(open.id);
      return;
    }
    const key = `${project}\n${agentId}\n${replaces || ''}\n${chatId || ''}`;
    let made = starting.get(key);
    if (!made) {
      made = attempt(() =>
        rpcAt(at).terminals.create({
          kind: 'agent',
          agentId,
          ...(replaces ? { replaces } : {}),
          ...(chatId ? { chatId } : {}),
        }),
      ).then((t) => t?.id || null);
      starting.set(key, made);
      void made.finally(() => starting.get(key) === made && starting.delete(key));
    }
    void made.then((tid) => {
      if (!live) return;
      if (tid) setId(tid);
      // (attempt() said what went wrong)
      else onFail();
    });
    return () => void (live = false);
    // (onFail changes with every draw of the tab; what to open doesn't)
  }, [agentId, at, project, fresh, chatId]);
  // (the bar's Full page link opens this terminal on the Terminals page)
  useEffect(() => onOpen(id), [id]);
  const info = id ? d?.terminals?.find((t) => t.id === id) : undefined;
  if (info) seen.current = true;
  const ended = !!id && (info?.exited || (seen.current && !info));
  // the agent's engine, model or effort changed since it started: it runs on the old ones until restarted
  const launch = info?.launch;
  const changed = !ended && launchChanged(launch, agent);
  const sameProgram = launch?.engine === agent.engine;
  const named = (a: Pick<TerminalLaunch, 'engine'> & Partial<Pick<TerminalLaunch, 'model' | 'effort'>>) =>
    `${sameProgram ? '' : `${ENGINE_LABEL[a.engine] || a.engine} · `}${withEffort({ ...a, provider: agent.provider })}`;
  return (
    <div className={`flex flex-col gap-2 flex-1 min-h-0 ${edge}`}>
      {ended ? (
        <div className="flex items-center gap-2 px-3 text-[13px] text-dim">
          <span className="flex-1 min-w-0">The terminal has ended.</span>
          <Button size="tiny" variant="ghost" onClick={() => setFresh((f) => ({ n: f.n + 1, replaces: id }))}>
            <Icon name="rotate-ccw" size={13} />
            Start again
          </Button>
        </div>
      ) : null}
      {changed && launch && id ? (
        <div className="agent-tui-changed flex items-center gap-2 px-3 text-[13px] text-dim">
          <span className="flex-1 min-w-0">
            This terminal runs on {named(launch)}. Restart it on {named(agent)}
            {agent.engine === 'claude-code' && sameProgram && info?.resumes
              ? ': the conversation carries on.'
              : ': it starts a new conversation.'}
          </span>
          <Button
            size="tiny"
            variant="ghost"
            onClick={() => setFresh((f) => ({ n: f.n + 1, replaces: id, restart: true }))}
          >
            <Icon name="rotate-ccw" size={13} />
            Restart
          </Button>
        </div>
      ) : null}
      {id ? (
        <Suspense fallback={null}>
          <XTerm key={id} id={id} className="agent-tui flex-1 min-h-0 px-3 pt-2 pb-1" />
        </Suspense>
      ) : null}
    </div>
  );
}

function AgentChatPane({
  agentId,
  ask,
  projectId,
  edge,
}: {
  agentId: string;
  ask: FocusAsk;
  projectId?: string;
  edge: string;
}) {
  const d = useAppState();
  // (a chat of a project that isn't open: its agents are fetched from that project)
  const theirs = useProjectAgents(projectId);
  const at = projectAt(projectId);
  const agent = projectId ? theirs.find((a) => a.id === agentId) : d?.agents.find((a) => a.id === agentId);
  // the terminal or the chat: Settings › Agent windows picks which one the tab opens on, the bar's button switches
  const [tuiPicked, setTui] = useState(() => state.data?.settings?.agentTui === true);
  const tui = tuiPicked && hasTui(agent);
  ask.tui = tui;
  const [termId, setTermId] = useState<string | null>(null);
  // the chat (and the AI SDK) loads once it is first shown, not for a tab that opens on the terminal; it then stays,
  // hidden while the terminal shows, so it keeps what it had
  const [chatShown, setChatShown] = useState(false);
  if (agent && !tui && !chatShown) setChatShown(true);
  // the chat picked (when the tab opens, or New chat): undefined while looking for its latest one,
  // null for a new one, made by the first message. n tells picks apart, so New chat starts afresh.
  const [pick, setPick] = useState<{ id: string | null; n: number } | undefined>(undefined);
  // the chat shown, for the Full page link (a first message makes one without starting the view again)
  const [chatId, setChatId] = useState<string | null>(null);
  const root = useRef<HTMLDivElement>(null);
  const tray = useMemo(() => attachTray({ project: projectId }), [projectId]);
  // New chat was clicked: a slow first look for the latest chat must not take the tab back to it
  const chosen = useRef(false);
  useEffect(() => {
    let live = true;
    chosen.current = false;
    // its own conversations, not the sessions it keeps for each team chat, nor a private one (a gateway's, a task's)
    void rpcAt(at)
      .agents.chats.list({ id: agentId })
      .catch((): ChatSummary[] => [])
      .then((chats) => {
        if (!live || chosen.current) return;
        const id = chats.find((c) => !isTeamSession(c) && !c.conversationId)?.id || null;
        setPick({ id, n: 0 });
        setChatId(id);
      });
    return () => void (live = false);
  }, [agentId, at]);
  useEffect(() => {
    const off = tray.dropZone(root.current!, `Drop files or folders for ${agent?.name || 'the agent'}`);
    return () => {
      off();
      // the tab closed: unsent attachments go too
      tray.discard();
    };
    // (the drop zone's text is set once; the agent's name hardly changes while the tab is open)
  }, [tray]);
  // focus asked for before the box existed: given as soon as it does. It looks only until the box is
  // there (once it is, renderAgentChat's focus() gives it straight away), and again after New chat.
  useEffect(() => {
    if (!pick || tui) return;
    const t = setInterval(() => {
      if (!ask.api.current || !root.current?.querySelector('textarea')) return;
      clearInterval(t);
      if (ask.wanted) {
        ask.wanted = false;
        ask.api.current.focus();
      }
    }, 50);
    return () => clearInterval(t);
  }, [pick, ask, tui]);

  const fresh = async () => {
    const c = await attempt(() => rpcAt(at).agents.chats.create({ id: agentId }));
    if (c) openOne(c.id);
  };
  // its earlier chats (its own: not the sessions it keeps for team chats, nor a gateway's)
  const listChats = async (): Promise<ChatListItem[]> =>
    (await rpcAt(at).agents.chats.list({ id: agentId }))
      .filter((c) => !isTeamSession(c) && !c.conversationId)
      .map((c) => ({
        id: c.id,
        title: c.title || 'Chat',
        updatedAt: c.updatedAt,
        count: c.count,
        open: c.id === chatId,
      }));
  const openOne = (id: string | null) => {
    chosen.current = true;
    setPick((p) => ({ id, n: (p?.n || 0) + 1 }));
    setChatId(id);
  };
  const removeOne = async (c: ChatListItem) => {
    if ((await attempt(() => rpcAt(at).agents.chats.remove({ id: agentId, chatId: c.id }))) === undefined) return false;
    // (the open one is gone: a new chat starts with your next message)
    if (c.id === chatId) openOne(null);
    return true;
  };
  const renameOne = async (c: ChatListItem, title: string) =>
    (await attempt(() => rpcAt(at).agents.chats.change({ id: agentId, chatId: c.id, title }))) !== undefined;
  const chats = {
    load: listChats,
    onOpen: (c: ChatListItem) => openOne(c.id),
    onRemove: removeOne,
    onRename: renameOne,
  };
  // a Claude Code terminal carries on the chat's conversation: a tab with no chat yet makes one for it to carry on
  const needsChat = tui && !!pick && !chatId && agent?.engine === 'claude-code';
  const making = useRef(false);
  useEffect(() => {
    if (!needsChat || making.current) return;
    making.current = true;
    void attempt(() => rpcAt(at).agents.chats.create({ id: agentId })).then((c) => {
      making.current = false;
      if (c?.id) openOne(c.id);
      else setTui(false);
    });
  }, [needsChat]);
  // back to the chat: it shows what was said in the terminal meanwhile
  const switchView = () => {
    if (tui && termId)
      void rpcAt(at)
        .terminals.sync({ id: termId })
        .catch(() => {});
    setTui(!tui);
  };
  const chip = useMemo(
    () => (agent ? modelChip(agent, { compact: true, at }) : null),
    [agent?.id, agent?.model, agent?.engine, agent?.provider, at],
  );
  // in the terminal the chat's model chip is hidden: the bar has its own, to switch the engine or model from there
  const barChip = useMemo(
    () => (tui && agent ? modelChip(agent, { compact: true, at }) : null),
    [tui, agent?.id, agent?.model, agent?.engine, agent?.provider, agent?.effort, at],
  );
  return (
    <div className="flex flex-col gap-2 h-full" ref={root}>
      <div className="flex flex-wrap items-center justify-end gap-x-2 gap-y-1.5 pt-1">
        {hasTui(agent) ? (
          <Button
            size="tiny"
            variant="ghost"
            className="agent-tui-switch"
            title={tui ? 'Back to the chat' : `Open ${agent?.name || 'the agent'}'s own terminal screen here`}
            onClick={switchView}
          >
            <Icon name={tui ? 'message-square' : 'terminal'} size={13} />
            {tui ? 'Chat' : 'Terminal'}
          </Button>
        ) : null}
        {barChip ? <DomNode as="span" className="agent-tui-model" make={() => barChip} deps={[barChip]} /> : null}
        <span className="flex-1 min-w-0" />
        {tui ? null : (
          <Button size="tiny" variant="ghost" title="Start a fresh conversation" onClick={() => void fresh()}>
            <Icon name="plus" size={13} />
            New chat
          </Button>
        )}
        <DomNode
          as="span"
          make={() => memoryButton(agentId, agent?.name, { size: 'tiny', projectId })}
          deps={[agentId, agent?.name, projectId]}
        />
        {projectId ? null : (
          <ButtonLink
            size="tiny"
            variant="ghost"
            title={tui ? 'Open the terminal on the Terminals page' : 'Open the full chat page'}
            href={
              tui && termId ? `#/terminals/${termId}` : chatId ? `#/agents/${agentId}/${chatId}` : `#/agents/${agentId}`
            }
          >
            <Icon name="maximize-2" size={13} />
            Full page
          </ButtonLink>
        )}
      </div>
      {tui && agent && pick && !needsChat ? (
        <AgentTerminal
          agentId={agentId}
          agent={agent}
          chatId={chatId}
          projectId={projectId}
          onFail={() => setTui(false)}
          onOpen={setTermId}
          edge={edge}
        />
      ) : null}
      <div className={tui ? 'hidden' : 'contents'}>
        {agent && pick && chatShown ? (
          <Suspense fallback={null}>
            <ChatView
              key={pick.n}
              agent={{
                id: agent.id,
                name: agent.name,
                emoji: agent.emoji,
                picture: agent.picture,
                specialty: agent.specialty,
              }}
              chatId={pick.id}
              compact
              tray={tray}
              footer={chip}
              onChat={(c: Chat) => setChatId(c.id)}
              onFork={(c: Chat) => openOne(c.id)}
              apiRef={ask.api}
              chats={chats}
              {...(projectId ? { agents: theirs, projectId } : {})}
            />
          </Suspense>
        ) : null}
      </div>
    </div>
  );
}

/** Draws the agent's chat into a tab of the floating window. */
/** projectId: the agent's project, when it isn't the open one (an Overview pane): its requests go there (projectAt).
 *  terminalEdge: classes that take the terminal out over the tab's padding, to its edges (the tab's own padding). */
export function renderAgentChat(
  container: HTMLElement,
  agentId: string,
  { projectId, terminalEdge = '' }: { projectId?: string; terminalEdge?: string } = {},
): AgentChatApi {
  const ask: FocusAsk = { wanted: false, api: { current: null }, tui: false };
  const root = createAppRoot(container);
  root.render(
    <StrictMode>
      <AgentChatPane agentId={agentId} ask={ask} projectId={projectId} edge={terminalEdge} />
    </StrictMode>,
  );
  return {
    focus: () => {
      // (the terminal takes the keys itself: xterm's own text box)
      if (ask.tui) return void container.querySelector<HTMLElement>('.agent-tui textarea')?.focus();
      const box = container.querySelector('textarea');
      if (ask.api.current && box) ask.api.current.focus();
      else ask.wanted = true;
    },
    destroy: () => root.unmount(),
  };
}
