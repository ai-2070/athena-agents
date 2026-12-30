import { describe, expect, it, vi } from 'vitest';
import type { EveModelMessage, HarnessCompactContext } from 'eve/experimental/harness';
import agent from '../../runtime/eve/agent/agent.ts';
import { VOICE_INSTRUCTIONS, voicedCompaction } from '../../runtime/eve/agent/lib/compaction.ts';
import { compactWith } from '../compaction/run.ts';

// A chat long enough that a requested compaction summarizes its start and keeps the newest part.
const history: EveModelMessage[] = Array.from({ length: 16 }, (_, i): EveModelMessage[] =>
  i % 2 === 0
    ? [{ role: 'user', kind: 'user', content: `ok round ${i}, the flaky test again. ${'more detail '.repeat(40)}` }]
    : [{ role: 'assistant', content: `ugh, that one. round ${i}: ${'what I tried '.repeat(40)}` }],
).flat();

const estimate = (messages: readonly EveModelMessage[]) => Math.ceil(JSON.stringify(messages).length / 4);

// (only what compaction reads of Eve's context)
function context(call: HarnessCompactContext['call'], messages = history): HarnessCompactContext {
  return {
    getHistory: async () => messages,
    requested: true,
    overflow: false,
    tokens: estimate(messages) + 500,
    fixedTokens: 500,
    session: { id: 'voice-proof' },
    model: { provider: 'athena.chat', id: 'proof', contextWindowTokens: 64000 },
    estimate,
    call,
    abortSignal: new AbortController().signal,
  } as unknown as HarnessCompactContext;
}

const compact = (ctx: HarnessCompactContext) => compactWith(voicedCompaction, ctx);

describe('Eve compaction keeps the conversation voice', () => {
  it('is the compaction the Eve agent runs', () => {
    expect(agent.experimental?.harness).toBe(voicedCompaction);
  });

  it("adds the voice to Eve's own checkpoint prompt, and the summary comes back as the agent's own message", async () => {
    const call = vi.fn<HarnessCompactContext['call']>(async () => ({
      messages: [],
      text: 'we were chasing that flaky test',
      finishReason: 'stop',
    }));
    const result = await compact(context(call));

    expect(call).toHaveBeenCalledTimes(1);
    const system = String(call.mock.calls[0]?.[0].instructions);
    // Eve's prompt still sets what a checkpoint must keep; the voice comes after it, so it has the last word.
    expect(system).toContain('CONTEXT CHECKPOINT COMPACTION');
    expect(system.endsWith(`\n\n${VOICE_INSTRUCTIONS}`)).toBe(true);

    const summary = result?.findIndex((m) => m.role === 'user' && m.kind === 'context.compaction');
    expect(summary).toBeGreaterThanOrEqual(0);
    expect(result?.[(summary ?? 0) + 1]).toEqual({ role: 'assistant', content: 'we were chasing that flaky test' });
    // The newest messages stay word for word after the summary.
    expect(result?.at(-1)).toEqual(history.at(-1));
  });

  it('reads its own summary back when it compacts again, and keeps one checkpoint', async () => {
    const first = await compact(
      context(async () => ({ messages: [], text: 'we were chasing that flaky test', finishReason: 'stop' })),
    );
    const later: EveModelMessage[] = [...(first ?? []), ...history.slice(0, 10)];
    const call = vi.fn<HarnessCompactContext['call']>(async () => ({
      messages: [],
      text: 'still on that flaky test',
      finishReason: 'stop',
    }));
    const result = await compact(context(call, later));

    const prompt = JSON.stringify(call.mock.calls[0]?.[0].messages);
    expect(prompt).toContain('we were chasing that flaky test');
    expect(result?.filter((m) => m.role === 'user' && m.kind === 'context.compaction')).toHaveLength(1);
    expect(result?.[1]).toEqual({ role: 'assistant', content: 'still on that flaky test' });
  });
});
