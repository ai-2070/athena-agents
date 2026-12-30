// What a webhook sent, as something an automation starts on. It is kept with the webhook's deliveries (for a week, and
// only when the webhook keeps what was sent), never in the log of what happened.
import { header, readable } from '../webhooks/verify.ts';
import { deliveries, webhooks } from '../webhooks/store.ts';
import { recentEvents } from './events.ts';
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

/** What an automation can be tested or run on: what happened in the project, and what its own webhooks still keep.
 *  Oldest first. */
export function eventsFor(automationId?: string): AutomationEvent[] {
  const mine = new Map(
    webhooks
      .list()
      .filter((h) => automationId && h.automationId === automationId)
      .map((h) => [h.id, h]),
  );
  // (what was sent is kept only once the sender proved itself)
  const sent = deliveries.list().flatMap((d) => {
    const h = mine.get(d.webhookId);
    return h && d.body !== undefined ? [webhookEvent(h, d, d.body)] : [];
  });
  return [...recentEvents(), ...sent].sort((a, b) => a.at - b.at);
}

/** Which webhook sent it or led to it, for a run started by hand on it: its "ask first" still counts. */
export function sourceOfEvent(e: AutomationEvent): WebhookOrigin | undefined {
  if (e.webhook) return e.webhook;
  const d = e.type === 'webhook' ? deliveries.get(e.id.slice(PREFIX.length)) : null;
  const h = d && webhooks.get(d.webhookId);
  return h ? webhookSource(h, d) : undefined;
}
