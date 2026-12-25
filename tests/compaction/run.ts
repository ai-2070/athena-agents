import type { EveModelMessage, Harness, HarnessCompactContext } from 'eve/experimental/harness';

/** Runs a harness's compaction the way Eve does, outermost layer first, each reaching the next with `below`. For the
 *  test and scripts/compaction-ab.ts, which have no agent run to do it. */
export async function compactWith(
  harness: Harness,
  ctx: HarnessCompactContext,
  from = 0,
): Promise<readonly EveModelMessage[] | undefined> {
  const at = harness.layers.findIndex((layer, i) => i >= from && layer.compact);
  const compact = harness.layers[at]?.compact;
  if (!compact) return undefined;
  return (await compact(ctx, () => compactWith(harness, ctx, at + 1))) ?? undefined;
}
