// Questions agents asked you (ask_user): the card with the choices as buttons and a box for an answer in
// your own words. Shown in the Outbox, in the Needs you drawer, and in the chat while the agent waits there.
import { useState } from 'react';
import { attempt, ago, md, refreshSoon } from './core.ts';
import { projectAt } from './client/connection.ts';
import { rpc, rpcAt } from './client/rpc.ts';
import { projectList } from './projectlist.ts';
import { DomNode, mountReact, useAppState } from './ui/react.tsx';
import { Button } from './ui/button.tsx';
import { Pill } from './ui/marks.tsx';
import type { PillTone } from './ui/marks.tsx';
import type { AgentQuestion } from '../shared/types.ts';

const STATUS: Record<AgentQuestion['status'], [PillTone, string]> = {
  waiting: ['warn', 'asks you'],
  answered: ['ok', 'answered'],
  dismissed: ['dim', 'dismissed'],
  closed: ['dim', 'closed'],
};

/** Where your answer went, in plain words. */
export function deliveredText(q: AgentQuestion): string {
  const who = q.agentName || 'the agent';
  if (q.delivered === 'live') return `${who} got it right away.`;
  if (q.delivered === 'chat') return `Sent to ${who}'s chat as a new message.`;
  if (q.delivered === 'team') return `Sent to ${who} in the ${q.teamName || 'team'} chat.`;
  return q.note || '';
}

const isShort = (s: string) => s.length <= 320 && s.split('\n').length <= 6;
/** What shows at once of a question's detail, and what is folded away: a long one (a whole assignment) would push
 *  the answer box off the screen. A short first paragraph (often the error itself) stays in view. */
export function splitDetail(detail: string): { shown: string; folded: string } {
  const text = detail.trim();
  if (isShort(text)) return { shown: text, folded: '' };
  const at = text.search(/\n\s*\n/);
  const lead = at < 0 ? '' : text.slice(0, at);
  // (never cut inside a code block)
  if (lead && isShort(lead) && !/```|~~~/.test(lead)) return { shown: lead, folded: text.slice(at).trim() };
  return { shown: '', folded: text };
}

/** A question's detail, in Markdown. */
function Detail({ text, className = '' }: { text: string; className?: string }) {
  return (
    <DomNode
      className={`text-[13px] leading-relaxed text-dim wrap-anywhere [&>:first-child>:first-child]:mt-0 [&>:first-child>:last-child]:mb-0 ${className}`.trim()}
      make={() => md(text)}
      deps={[text]}
    />
  );
}

/** Whose chat a tool call is in: its question is that agent's, asked in that chat. */
export interface QuestionOwner {
  agentId: string;
  chatId: string | null;
}

/** The questions of a project that isn't open, for a chat of it in an Overview pane (the open project's are in the
 *  app state). */
export const projectQuestions = projectList<AgentQuestion>((at) => rpcAt(at).questions.list(), ['questions']);

/** The waiting question in the list that a chat's ask_user call made (matched by its text, newest first,
 *  and by the agent and chat it is in: two agents asking the same thing each answer their own). */
export function questionFor(
  list: readonly AgentQuestion[] | undefined,
  input: unknown,
  owner?: QuestionOwner | null,
): AgentQuestion | null {
  const asked =
    input && typeof input === 'object'
      ? String((input as { question?: unknown }).question ?? '')
          .trim()
          .slice(0, 2000)
      : '';
  if (!asked) return null;
  // (a question asked outside a known chat has no chatId: then the agent alone decides)
  const theirs = (q: AgentQuestion) =>
    !owner || (q.agentId === owner.agentId && (!q.chatId || !owner.chatId || q.chatId === owner.chatId));
  return [...(list || [])].reverse().find((q) => q.status === 'waiting' && q.question === asked && theirs(q)) || null;
}

/** Where a card is shown: the Outbox page, under the tool call in a chat, or in the Needs you drawer. */
export type QuestionPlace = 'outbox' | 'chat' | 'drawer';
const CARD: Record<QuestionPlace, string> = {
  outbox: 'panel question',
  chat: 'question in-chat',
  drawer: 'approval question',
};

/** One question: click a choice, or write an answer (or both: what you wrote goes along with the choice).
 *  project: the question's project when it isn't the open one (a chat in an Overview pane): answered there. */
export function QuestionCard({
  q,
  place = 'outbox',
  changed,
  project,
}: {
  q: AgentQuestion;
  place?: QuestionPlace;
  changed?: () => void;
  project?: string;
}) {
  const at = projectAt(project);
  const inChat = place === 'chat';
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const waiting = q.status === 'waiting';
  const who = q.agentName || 'the agent';
  const answer = async (choice?: string) => {
    setBusy(true);
    const r = await attempt(
      () => rpcAt(at).questions.answer({ id: q.id, choice: choice || '', text }),
      `Sent to ${who}`,
    );
    setBusy(false);
    if (r) {
      setText('');
      changed?.();
    }
  };
  const dismiss = async () => {
    if (await attempt(() => rpcAt(at).questions.dismiss({ id: q.id }))) changed?.();
  };
  const remove = async () => {
    if (await attempt(() => rpc.questions.remove({ id: q.id }))) changed?.();
  };
  const [tone, label] = STATUS[q.status] || ['dim', q.status];
  const after = q.status === 'answered' ? deliveredText(q) : q.note || '';
  const { shown, folded } = splitDetail(q.detail || '');
  return (
    <div className={`${CARD[place]}${waiting ? ' waiting' : ''}`} role="group" aria-label={`Question from ${who}`}>
      <div className="flex flex-wrap items-center gap-2.5">
        <Pill tone={tone}>{label}</Pill>
        {inChat ? <span className="hint">Also in your Outbox</span> : <b>{q.agentName || 'An agent'}</b>}
        {inChat ? null : (
          <span className="hint">{`${q.teamName ? `team ${q.teamName} · ` : ''}${ago(q.createdAt)}`}</span>
        )}
      </div>
      <p className="text-[15px] leading-relaxed font-semibold whitespace-pre-wrap wrap-anywhere">{q.question}</p>
      {shown ? <Detail text={shown} /> : null}
      {folded ? (
        <details className="question-more">
          <summary className="cursor-pointer text-[12.5px] text-dim hover:text-ink">Show details</summary>
          <Detail text={folded} className="mt-2" />
        </details>
      ) : null}
      {waiting ? (
        <>
          {q.choices.length ? (
            // one row per choice: they are often whole sentences, so they wrap instead of running off the card
            <div className="grid gap-2">
              {q.choices.map((c) => (
                <button
                  key={c}
                  type="button"
                  className="w-full cursor-pointer rounded-ctl border border-line-2 bg-panel px-3.5 py-2.5 text-left text-[13.5px] leading-snug text-ink wrap-anywhere transition-colors enabled:hover:bg-panel-2 disabled:cursor-not-allowed disabled:opacity-45"
                  disabled={busy}
                  title={text.trim() ? 'Send this choice with your note' : 'Send this answer'}
                  onClick={() => void answer(c)}
                >
                  {c}
                </button>
              ))}
            </div>
          ) : null}
          <textarea
            rows={2}
            aria-label={`Answer ${who}`}
            placeholder={
              q.choices.length ? 'Add a note, or answer in your own words…' : `Answer ${who} in your own words…`
            }
            value={text}
            disabled={busy}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && (e.ctrlKey || e.metaKey) && text.trim() && void answer()}
          />
          <div className="flex flex-wrap items-center gap-2.5">
            <Button
              size="small"
              variant={text.trim() ? 'primary' : 'ghost'}
              disabled={busy || !text.trim()}
              title="Send what you wrote (Ctrl+Enter)"
              onClick={() => void answer()}
            >
              Send answer
            </Button>
            <span className="min-w-0 flex-1" />
            <Button
              variant="ghost"
              size="small"
              disabled={busy}
              title={`Close it without answering: ${who} hears you passed`}
              onClick={() => void dismiss()}
            >
              Dismiss
            </Button>
          </div>
        </>
      ) : (
        <>
          {q.status === 'answered' ? (
            <p>
              <span className="hint">You answered: </span>
              {[q.choice, q.reply].filter(Boolean).join(' · ')}
            </p>
          ) : null}
          {after ? <p className="hint">{after}</p> : null}
          {place !== 'outbox' ? null : (
            <div className="flex flex-wrap items-center gap-2.5">
              <Button size="tiny" variant="ghost" onClick={() => void remove()}>
                Remove
              </Button>
            </div>
          )}
        </>
      )}
    </div>
  );
}

/** The questions waiting for you, as cards in the Needs you drawer (it follows the app state by itself). */
function DrawerQuestions() {
  const asked = useAppState()?.questions || [];
  return (
    <>
      {asked.map((q) => (
        <QuestionCard key={q.id} q={q} place="drawer" changed={() => refreshSoon(0)} />
      ))}
    </>
  );
}

/** Draws the waiting questions into el (the drawer is plain DOM: it keeps el, so a half-typed answer stays). */
export function mountDrawerQuestions(el: HTMLElement): { unmount: () => void } {
  return mountReact(el, <DrawerQuestions />);
}
