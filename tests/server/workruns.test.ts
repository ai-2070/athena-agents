// Tasks board runs on the run board (workruns.ts): each run of a card's work is a vercel/board task its worker claims,
// renews and settles the way the work ends, following what is saved on the card.
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { activeProject } from '../../server/store.ts';
import { dataPath } from '../../server/util.ts';
import { addBoardComment, addBoardTask, editBoardTask, removeBoardTask } from '../../server/taskboard.ts';
import {
  RUNS_CHANNEL,
  RUN_LEASE,
  cardRuns,
  claimToken,
  closeRunBoards,
  runBoard,
  syncRuns,
  workerProfile,
} from '../../server/workruns.ts';
import { uid } from '../../server/util.ts';
import type { TaskWork } from '../../shared/types.ts';

const project = () => activeProject().id;
function card(title = 'Write the menu') {
  return addBoardTask(project(), { title, description: 'Three coffees and a cake.' });
}
/** Saves work on a card, as boardwork.ts does when it starts or settles it. */
function work(taskId: string, patch: Partial<TaskWork>): TaskWork {
  let saved: TaskWork | undefined;
  editBoardTask(project(), taskId, (t) => {
    t.work = {
      operationId: uid('r'),
      conversationId: `board-${taskId}`,
      target: { kind: 'agent', id: 'barista' },
      startedAt: Date.now(),
      state: 'working',
      ...t.work,
      ...patch,
    };
    saved = t.work;
  });
  return saved!;
}
async function runsOf(taskId: string) {
  return cardRuns(project(), taskId);
}
const state = async (taskId: string) => (await runsOf(taskId)).map((r) => r.task?.state);

describe('runs on the run board', () => {
  it('makes no run board for a project with no work', async () => {
    card('Nothing going');
    await syncRuns();
    expect(fs.existsSync(path.join(dataPath('projects', project(), 'runs', 'local.db')))).toBe(false);
  });

  it('puts work that starts on the run board, claimed by its worker, once', async () => {
    const t = card();
    const w = work(t.id, { state: 'starting' });
    await syncRuns();
    await syncRuns();
    const runs = await runsOf(t.id);
    expect(runs).toHaveLength(1);
    const [run] = runs;
    expect(run.channel).toBe(RUNS_CHANNEL);
    expect(run.text).toBe(
      `Task #${t.number} on the Tasks board of project "${activeProject().name}": Write the menu\n\nThree coffees and a cake.`,
    );
    expect(run.labels).toMatchObject({
      card: t.id,
      number: String(t.number),
      op: w.operationId,
      worker: 'agent:barista',
    });
    expect(run.task?.state).toBe('claimed');
    expect(run.task?.claim?.actor).toBe('board:client:agent-barista');
    const left = Date.parse(run.task!.claim!.until) - Date.now();
    expect(left).toBeGreaterThan((RUN_LEASE - 60) * 1000);
  });

  it('completes the run with what the worker said last when the work goes to review', async () => {
    const t = card();
    work(t.id, {});
    await syncRuns();
    addBoardComment(project(), t.id, 'The menu is in menu.md.', 'agent:barista');
    work(t.id, { state: 'review', endedAt: Date.now() });
    await syncRuns();
    const [run] = await runsOf(t.id);
    expect(run.task).toMatchObject({ state: 'completed', result: 'The menu is in menu.md.', claim: null });
  });

  it('blocks the run with the reason, and fails it when the work needs a look', async () => {
    const blocked = card('Order beans');
    work(blocked.id, {});
    const review = card('Price the cake');
    work(review.id, {});
    await syncRuns();
    work(blocked.id, { state: 'blocked', note: 'The supplier needs a card number.' });
    work(review.id, { state: 'needs-review', note: 'Its run failed.' });
    await syncRuns();
    expect((await runsOf(blocked.id))[0].task).toMatchObject({
      state: 'blocked',
      blocked: { kind: 'blocked', reason: 'The supplier needs a card number.' },
    });
    expect((await runsOf(review.id))[0].task).toMatchObject({ state: 'failed', reason: 'Its run failed.' });
  });

  it('claims a failed run again when checking finds its work going', async () => {
    const t = card();
    work(t.id, {});
    await syncRuns();
    work(t.id, { state: 'needs-review', note: 'It was saved but may not have started.' });
    await syncRuns();
    expect(await state(t.id)).toEqual(['failed']);
    work(t.id, { state: 'working', note: undefined });
    await syncRuns();
    expect(await state(t.id)).toEqual(['claimed']);
  });

  it('cancels the run when the work is stopped, and when the card is removed', async () => {
    const stopped = card('Stopped');
    work(stopped.id, {});
    const removed = card('Removed');
    work(removed.id, {});
    await syncRuns();
    work(stopped.id, { state: 'stopped' });
    removeBoardTask(project(), removed.id);
    await syncRuns();
    expect((await runsOf(stopped.id))[0].task).toMatchObject({
      state: 'canceled',
      reason: 'Stopped on the Tasks board.',
    });
    expect((await runsOf(removed.id))[0].task).toMatchObject({ state: 'canceled', reason: 'The task was removed.' });
  });

  it('cancels an old blocked run when the card starts again, and claims the new one', async () => {
    const t = card();
    const first = work(t.id, {});
    await syncRuns();
    work(t.id, { state: 'blocked', note: 'Needs you.' });
    await syncRuns();
    const second = work(t.id, { operationId: uid('r'), state: 'working', note: undefined, startedAt: Date.now() });
    await syncRuns();
    const runs = await runsOf(t.id);
    expect(runs.map((r) => [r.labels.op, r.task?.state, r.task?.reason])).toEqual([
      [first.operationId, 'canceled', 'A newer start took its place.'],
      [second.operationId, 'claimed', null],
    ]);
  });

  it('claims the run again when its claim ended meanwhile (the lease ran out)', async () => {
    const t = card();
    const w = work(t.id, {});
    await syncRuns();
    const [run] = await runsOf(t.id);
    const b = await runBoard(project());
    await b.tasks.held(run.id, { epoch: run.task!.epoch, token: claimToken(w.operationId) }).release();
    expect(await state(t.id)).toEqual(['ready']);
    await syncRuns();
    const [again] = await runsOf(t.id);
    expect(again.task?.state).toBe('claimed');
    expect(again.task?.epoch).toBe(run.task!.epoch + 1);
  });

  it('labels the run with whom the Brain handed it to', async () => {
    const t = card();
    work(t.id, { target: { kind: 'brain', id: 'brain' } });
    await syncRuns();
    expect((await runsOf(t.id))[0].task?.claim?.actor).toBe('board:client:brain');
    work(t.id, { handedTo: { kind: 'team', id: 'kitchen' } });
    await syncRuns();
    expect((await runsOf(t.id))[0].labels).toMatchObject({ worker: 'brain', handed: 'team:kitchen' });
  });

  it('opens a closed run board again', async () => {
    const t = card();
    work(t.id, {});
    await syncRuns();
    await closeRunBoards();
    work(t.id, { state: 'review' });
    await syncRuns();
    expect(await state(t.id)).toEqual(['completed']);
  });
});

describe('workerProfile', () => {
  it('names a worker the way vercel/board takes a profile, never two the same', () => {
    expect(workerProfile('brain')).toBe('brain');
    expect(workerProfile('agent:barista')).toBe('agent-barista');
    expect(workerProfile('team:kitchen_2')).toBe('team-kitchen_2');
    const odd = ['agent:Barista', 'agent:barista.v2', 'agent:' + 'x'.repeat(40), 'agent:___', 'team:Ünïcode'];
    const names = odd.map(workerProfile);
    for (const n of names) expect(n).toMatch(/^[a-z0-9][a-z0-9_-]{0,31}$/);
    expect(new Set([...names, workerProfile('agent:barista')]).size).toBe(odd.length + 1);
    expect(workerProfile('agent:Barista')).not.toBe(workerProfile('agent:barista'));
  });

  it('gives a run the same token after a restart, and a different one per run', () => {
    expect(claimToken('r1')).toBe(claimToken('r1'));
    expect(claimToken('r1')).not.toBe(claimToken('r2'));
    expect(claimToken('r1')).toMatch(/^[\w-]{43}$/);
  });
});
