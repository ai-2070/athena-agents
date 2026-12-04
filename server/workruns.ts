// Runs on the Tasks board, kept as tasks of a vercel/board board (@vercel/board's local(): SQLite in
// data/projects/<id>/runs). Each time an agent, a team or the Brain picks up a card, that run is a task in the
// project's run board, claimed by the worker with a lease the board loop renews, and settled the way the card's work
// ends: completed for In review, blocked with the reason, failed when it needs a look, canceled when stopped.
// The cards stay in board.json. The runs follow the work saved on them (boardwork.ts calls syncRuns on each pass), so
// a restart or a missed step is put right on the next pass. Nothing here changes a card.
import crypto from 'node:crypto';
import path from 'node:path';
import { listProjects, withProject } from './store.ts';
import { dataPath, exists, readJSON, writeJSON } from './util.ts';
import { savedBoardTasks } from './taskboard.ts';
import type { Board, ClaimedTask, HeldTask, MessageView } from '@vercel/board';
import type { LocalBackend } from '@vercel/board/backend-local';
import type { Project, ProjectTask, TaskWork } from '../shared/types.ts';

/** The channel of a project's run board that holds its runs. */
export const RUNS_CHANNEL = 'work';
/** How long a claim lasts (seconds); the loop renews it once less than RENEW_BELOW is left. */
export const RUN_LEASE = 15 * 60;
const RENEW_BELOW = 5 * 60 * 1000;
// vercel/board's own limits: a message's text, and a task's result or reason
const TEXT_MAX = 10_000;
const NOTE_MAX = 1000;
// (boardwork.ts has the same list: importing it from there would be a cycle)
const ACTIVE: readonly TaskWork['state'][] = ['starting', 'working', 'waiting'];
const working = (w: TaskWork | undefined): w is TaskWork => !!w && ACTIVE.includes(w.state);

// ---------- the boards ----------
interface Kept {
  board: Board;
  backend: LocalBackend;
}
const open = new Map<string, Promise<Kept>>();
const runsDir = (projectId: string) => dataPath('projects', projectId, 'runs');

/** A project's run board, opened the first time it's needed (the package loads then, not at start). */
export function runBoard(projectId: string): Promise<Board> {
  let kept = open.get(projectId);
  if (!kept) {
    const opening = (async (): Promise<Kept> => {
      const [{ board }, { local }] = await Promise.all([
        import('@vercel/board'),
        import('@vercel/board/backend-local'),
      ]);
      const backend = local({ dir: runsDir(projectId) });
      return { board: board({ backend }), backend };
    })();
    kept = opening;
    open.set(projectId, opening);
    opening.catch(() => open.get(projectId) === opening && open.delete(projectId));
  }
  return kept.then((k) => k.board);
}

/** Closes the run boards' files (all, or one project's): at shutdown, and before a test's folder is removed. */
export async function closeRunBoards(projectId?: string): Promise<void> {
  const ids = projectId === undefined ? [...open.keys()] : [projectId];
  await Promise.allSettled(
    ids.map(async (id) => {
      const kept = open.get(id);
      open.delete(id);
      if (kept) await (await kept).backend.close();
    }),
  );
}

// ---------- who claims, and with what ----------
/**
 * The profile a worker claims runs as: brain, agent-<id> or team-<id>. Profiles take lowercase letters, numbers,
 * - and _ (32 at most, as Vercel's board allows), so an id with anything else, or a long one, is shortened and gets a
 * hash of it: no two workers share a profile.
 */
export function workerProfile(ref: string): string {
  if (ref === 'brain') return 'brain';
  const at = ref.indexOf(':');
  const kind = ref.slice(0, at);
  const id = ref.slice(at + 1);
  const slug = id
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 18);
  if (slug === id) return `${kind}-${slug}`;
  const hash = crypto.createHash('sha256').update(id).digest('hex').slice(0, 6);
  return slug ? `${kind}-${slug}-${hash}` : `${kind}-${hash}`;
}
/** Who works on the run, as an assignee is written: brain, agent:<id> or team:<id>. */
const workerOf = (w: TaskWork) => (w.target.kind === 'brain' ? 'brain' : `${w.target.kind}:${w.target.id}`);

// A claim's token is made from the run's id with a secret of this computer's, so after a restart the dashboard can
// still write through a claim it made, and nothing that only reads the board can.
const SECRET_FILE = () => dataPath('run-claims.json');
let secret: Buffer | undefined;
function claimSecret(): Buffer {
  if (secret) return secret;
  const saved = readJSON<{ secret?: unknown }>(SECRET_FILE(), {});
  if (typeof saved.secret === 'string' && /^[\w-]{43}$/.test(saved.secret))
    return (secret = Buffer.from(saved.secret, 'base64url'));
  const made = crypto.randomBytes(32);
  writeJSON(SECRET_FILE(), { secret: made.toString('base64url') });
  return (secret = made);
}
/** The token a run's claim carries: 32 bytes in base64url, as vercel/board takes one. */
export const claimToken = (operationId: string): string =>
  crypto.createHmac('sha256', claimSecret()).update(operationId).digest('base64url');

// ---------- what a run says ----------
/** Text cut to max characters, never through a character made of two. */
function cut(text: string, max: number): string {
  if (text.length <= max) return text;
  return `${text.slice(0, max - 1).replace(/[\uD800-\uDBFF]$/, '')}…`;
}
/** A run's text, for anyone who reads the run board: which task, and what it asks. */
function runText(p: Project, t: ProjectTask): string {
  return cut(
    `Task #${t.number} on the Tasks board of project "${p.name}": ${t.title}${t.description ? `\n\n${t.description}` : ''}`,
    TEXT_MAX,
  );
}
/** A finished run's result: what its worker said last on the card, else where the card went. */
function resultOf(t: ProjectTask, w: TaskWork): string {
  const said = (t.comments || []).findLast((c) => c.by !== 'you' && c.at >= w.startedAt && c.text.trim());
  return cut(said?.text.trim() || 'The work is done: the task is In review.', NOTE_MAX);
}
const reasonOf = (w: TaskWork, fallback: string) => cut(w.note?.trim() || fallback, NOTE_MAX);

// ---------- following the cards ----------
const codeOf = (e: unknown) => (e && typeof e === 'object' && 'code' in e ? String(e.code) : '');
type Claim = Pick<HeldTask | ClaimedTask, 'renew' | 'complete' | 'fail' | 'block'>;

async function runOf(b: Board, operationId: string): Promise<MessageView | null> {
  const { tasks } = await b.tasks.list({ channel: RUNS_CHANNEL, label: { op: operationId }, state: 'all', limit: 1 });
  return tasks[0]?.message ?? null;
}
const claim = (b: Board, run: MessageView, w: TaskWork) =>
  b.as(workerProfile(workerOf(w))).tasks.claim(run.id, { token: claimToken(w.operationId), lease: RUN_LEASE });

/** Does fn through the run's claim: the one it holds, or a new one when its lease ran out meanwhile. */
async function throughClaim(b: Board, run: MessageView, w: TaskWork, fn: (c: Claim) => Promise<unknown>) {
  const task = run.task!;
  if (task.state === 'claimed')
    try {
      return await fn(b.tasks.held(run.id, { epoch: task.epoch, token: claimToken(w.operationId) }));
    } catch (e) {
      if (codeOf(e) !== 'claim_lost') throw e;
    }
  return fn(await claim(b, run, w));
}

/** Work going on a card: its run is there and held by its worker, and the lease renewed in time. */
async function follow(b: Board, p: Project, t: ProjectTask, w: TaskWork): Promise<void> {
  const run =
    (await runOf(b, w.operationId)) ||
    (
      await b.tasks.create(RUNS_CHANNEL, {
        text: runText(p, t),
        labels: { card: t.id, number: String(t.number), op: w.operationId, worker: workerOf(w) },
        // (the same id again makes no second run)
        id: w.operationId,
      })
    ).task;
  const handed = w.handedTo ? `${w.handedTo.kind}:${w.handedTo.id}` : '';
  if (handed && run.labels.handed !== handed) await b.label(run.id, { set: { handed } });
  const task = run.task!;
  if (task.state === 'claimed') {
    if (Date.parse(task.claim?.until ?? '') - Date.now() >= RENEW_BELOW) return;
    await throughClaim(b, run, w, (c) => c.renew(RUN_LEASE));
    return;
  }
  // (failed: it needed a look, and checking it found it going again; blocked: the same)
  if (task.state === 'failed') await b.tasks.reopen(run.id);
  else if (task.state === 'blocked') await b.tasks.unblock(run.id);
  else if (task.state !== 'ready') return;
  await claim(b, run, w);
}

/** Work that ended on a card: its run ends the same way. */
async function settle(b: Board, run: MessageView, t: ProjectTask, w: TaskWork): Promise<void> {
  const state = run.task!.state;
  if (w.state === 'stopped') {
    await b.tasks.cancel(run.id, 'Stopped on the Tasks board.');
    return;
  }
  // (blocked or failed already: it was settled before)
  if (state !== 'claimed' && state !== 'ready') return;
  if (w.state === 'review') await throughClaim(b, run, w, (c) => c.complete(resultOf(t, w)));
  else if (w.state === 'blocked')
    await throughClaim(b, run, w, (c) => c.block(reasonOf(w, 'It cannot go on.'), { kind: 'blocked' }));
  else if (w.state === 'needs-review') await throughClaim(b, run, w, (c) => c.fail(reasonOf(w, 'It needs a look.')));
}

// A failing run is told once, not every second.
const told = new Set<string>();
function tell(where: string, e: unknown): void {
  const line = `${where}: ${e instanceof Error ? e.message : String(e)}`;
  if (told.has(line)) return;
  told.add(line);
  console.error(`Tasks board runs: ${line}`);
}

/** Every open run of a project: one whose card or work is gone is canceled, one whose work ended is settled. */
async function sweep(b: Board, p: Project, cards: ReadonlyMap<string, ProjectTask>): Promise<void> {
  const limit = 100;
  let after: string | undefined;
  do {
    const page = await b.tasks.list({ channel: RUNS_CHANNEL, state: 'open', limit, ...(after ? { after } : {}) });
    for (const { message: run } of page.tasks) {
      try {
        const card = cards.get(run.labels.card ?? '');
        const w = card?.work;
        if (!card || !w || w.operationId !== run.labels.op)
          await b.tasks.cancel(run.id, card ? 'A newer start took its place.' : 'The task was removed.');
        else if (!working(w)) await settle(b, run, card, w);
      } catch (e) {
        tell(`${p.name} run #${run.id}`, e);
      }
    }
    after = page.tasks.length === limit ? page.cursor : undefined;
  } while (after);
}

/** Makes every project's runs match the work saved on its cards. A project with no runs yet gets no run board. */
export async function syncRuns(): Promise<void> {
  const projects = listProjects();
  for (const id of open.keys()) if (!projects.some((p) => p.id === id)) await closeRunBoards(id);
  for (const p of projects) {
    try {
      const cards = withProject(p, () => savedBoardTasks(p.id));
      const going = cards.filter((t) => working(t.work));
      if (!going.length && !open.has(p.id) && !exists(path.join(runsDir(p.id), 'local.db'))) continue;
      const b = await runBoard(p.id);
      for (const t of going)
        try {
          await follow(b, p, t, t.work!);
        } catch (e) {
          tell(`${p.name} #${t.number}`, e);
        }
      await sweep(b, p, new Map(cards.map((t) => [t.id, t])));
    } catch (e) {
      tell(p.name, e);
    }
  }
}

/** A card's runs, oldest first, as its run board keeps them (newest work last). */
export async function cardRuns(projectId: string, taskId: string): Promise<MessageView[]> {
  const b = await runBoard(projectId);
  const out: MessageView[] = [];
  let after: string | undefined;
  do {
    const page = await b.tasks.list({
      channel: RUNS_CHANNEL,
      label: { card: taskId },
      state: 'all',
      limit: 100,
      ...(after ? { after } : {}),
    });
    out.push(...page.tasks.map((x) => x.message));
    after = page.tasks.length === 100 ? page.cursor : undefined;
  } while (after);
  return out;
}
