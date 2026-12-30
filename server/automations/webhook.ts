// What a webhook sent, as something an automation starts on. It is kept with the webhook's deliveries (for a week, and
// only when the webhook keeps what was sent), never in the log of what happened.
import { header, matchesEvent, readable } from '../webhooks/verify.ts';
import { deliveries, webhooks } from '../webhooks/store.ts';
import { recentEvents } from './events.ts';
import { refusal } from './store.ts';
import type { AutomationEvent, Webhook, WebhookDelivery, WebhookOrigin } from '../../shared/types.ts';

const PREFIX = 'delivery:';

export function webhookEvent(h: Webhook, d: WebhookDelivery, body: Buffer | string): AutomationEvent {
  return {
    id: `${PREFIX}${d.id}`,
    type: 'webhook',
    at: d.receivedAt,
    by: `webhook:${h.id}`,
    depth: 0,
    // (each delivery is something of its own: two at once don't hold each other back)
    subject: { kind: 'webhook', id: d.id, title: d.event ? `${h.name}: ${d.event}` : h.name },
    fields: {
      'webhook.name': h.name,
      'webhook.event': d.event || '',
      'webhook.body': readable(body, header(d.headers, 'content-type') || ''),
    },
  };
}
export const webhookSource = (h: Webhook, d: WebhookDelivery): WebhookOrigin => ({
  webhookId: h.id,
  deliveryId: d.id,
  askFirst: h.askFirst,
});

/** Whether only the start of what was sent was kept: its parts can't be read from that. */
const wasCut = (d: WebhookDelivery): boolean => d.body !== undefined && Buffer.byteLength(d.body) < d.bytes;

/** What an automation can be tested or run on: what happened in the project, and what its own webhooks still keep.
 *  Of that, only what could have started it: no checks of the address, repeats, or events the webhook skips. Oldest
 *  first. */
export function eventsFor(automationId?: string): AutomationEvent[] {
  const mine = new Map(
    webhooks
      .list()
      .filter((h) => automationId && h.automationId === automationId)
      .map((h) => [h.id, h]),
  );
  // (what was sent is kept only once the sender proved itself)
  const seen = new Set<string>();
  const sent = deliveries
    .list()
    .sort((a, b) => a.receivedAt - b.receivedAt)
    .flatMap((d) => {
      const h = mine.get(d.webhookId);
      if (!h || d.body === undefined || d.check || d.status === 'duplicate' || wasCut(d)) return [];
      if (h.events.length && !matchesEvent(h.events, d.event, d.body)) return [];
      // (one that was held back isn't remembered as received, so the sender's next try isn't marked as a repeat)
      const key = `${h.id}\n${d.senderId}`;
      if (d.senderId && seen.has(key)) return [];
      seen.add(key);
      return [webhookEvent(h, d, d.body)];
    });
  return [...recentEvents(), ...sent].sort((a, b) => a.at - b.at);
}

/** One thing to test or run it on, by id: also a delivery the list leaves out, when you pick that one yourself. */
export function findEvent(automationId: string | undefined, eventId: string): AutomationEvent | undefined {
  if (!eventId.startsWith(PREFIX)) return recentEvents().find((e) => e.id === eventId);
  const d = deliveries.get(eventId.slice(PREFIX.length));
  const h = d && webhooks.get(d.webhookId);
  if (!d || !h || !automationId || h.automationId !== automationId || d.body === undefined) return undefined;
  if (wasCut(d))
    throw refusal("What was sent is over 64 KB, too long to keep whole, so it can't be tested or run again.", 409);
  return webhookEvent(h, d, d.body);
}

/** Which webhook sent it or led to it, for a run started by hand on it: its "ask first" still counts. */
export function sourceOfEvent(e: AutomationEvent): WebhookOrigin | undefined {
  if (e.webhook) return e.webhook;
  const d = e.type === 'webhook' ? deliveries.get(e.id.slice(PREFIX.length)) : null;
  const h = d && webhooks.get(d.webhookId);
  return h ? webhookSource(h, d) : undefined;
}
