import type { ChatItem } from './types.ts';

export const isReset = (item: ChatItem): boolean => item.type === 'meta' && !!item.reset;
/** Where the agent's memory of a chat starts: after its last Clear memory, or at a message marked fresh (one changed
 *  or asked again right after a Clear memory), whichever comes later. */
export function memoryStart(items: readonly ChatItem[]): number {
  const at = items.findLastIndex((i) => isReset(i) || (i.type === 'user' && !!i.fresh));
  return at < 0 ? 0 : items[at].type === 'user' ? at : at + 1;
}
export const kTokens = (n: number | undefined): string =>
  n == null ? '?' : n >= 10000 ? `${Math.round(n / 1000)}k` : n >= 1000 ? `${(n / 1000).toFixed(1)}k` : String(n);
