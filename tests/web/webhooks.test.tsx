// The routine's Webhooks section, its dialogs, and Settings › Webhooks.
import { act } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { mountReact } from '../../web/ui/react.tsx';
import { eventNames, gitlabNames, openWebhookForm, pasteNote, Webhooks } from '../../web/views/webhook-list.tsx';
import { statusLine, tunnelLine, WebhooksTab } from '../../web/views/webhooks.tsx';
import type {
  WebhookCreated,
  WebhookDelivery,
  WebhookListing,
  WebhookStatus,
  WebhookTunnel,
} from '../../shared/types.ts';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const hook: WebhookListing = {
  id: 'w1',
  name: 'Pushes',
  routineId: 'r1',
  enabled: true,
  verify: { preset: 'github' },
  events: ['push'],
  askFirst: true,
  perMinute: 20,
  atOnce: 3,
  keepBodies: true,
  addressHint: 'k3Fq',
  needsAddress: false,
  hasSecret: true,
  lastDelivery: null,
};
const delivery: WebhookDelivery = {
  id: 'd1',
  webhookId: 'w1',
  receivedAt: Date.now() - 60_000,
  status: 'refused',
  reason: 'The GitHub signature is wrong.',
  event: 'push',
  senderId: null,
  bytes: 2,
  headers: {},
  routineRunId: null,
};
let status: WebhookStatus;
const tunnel = (over: Partial<WebhookTunnel> = {}): WebhookTunnel => ({
  share: 'off',
  state: 'off',
  address: '',
  reached: null,
  message: null,
  danger: false,
  link: null,
  linkLabel: null,
  changed: false,
  tools: { cloudflared: true, tailscale: true },
  toolPaths: { cloudflared: '', tailscale: '' },
  output: [],
  ...over,
});
let list: WebhookListing[];
let calls: { url: string; method: string; body: Record<string, unknown> }[];
let host: HTMLElement;
let unmount: () => void;
const settle = () => act(() => new Promise((resolve) => setTimeout(resolve, 30)));
const buttons = (root: ParentNode = document) => [...root.querySelectorAll<HTMLButtonElement>('button')];
const button = (label: string, root: ParentNode = document) => buttons(root).find((b) => b.textContent === label);
const click = async (label: string, root: ParentNode = document) => {
  await act(async () => button(label, root)!.click());
  await settle();
};

beforeEach(() => {
  document.body.innerHTML = '<div id="view"></div><div id="modal-root"></div><div id="toasts"></div>';
  host = document.getElementById('view')!;
  status = {
    on: true,
    listening: true,
    port: 4801,
    portSet: null,
    defaultPort: 4801,
    publicUrl: '',
    error: null,
    tunnel: tunnel(),
  };
  list = [hook];
  calls = [];
  vi.stubGlobal('fetch', async (url: string, init: RequestInit = {}) => {
    const method = init.method ?? 'GET';
    const body = JSON.parse(String(init.body ?? '{}')) as Record<string, unknown>;
    calls.push({ url, method, body });
    const path = url.replace(/^https?:\/\/[^/]+/, '').split('?')[0];
    let out: unknown = { ok: true };
    if (path === '/api/webhooks' && method === 'GET') out = list;
    else if (path === '/api/webhooks' && method === 'POST') {
      const made: WebhookCreated = {
        webhook: { ...hook, id: 'w2', name: String(body.name), verify: body.verify as WebhookListing['verify'] },
        address: 'http://127.0.0.1:4801/h/abcdefghijklmnopqrstuvwxyz0123456789ABCDEFG',
        secret: 'f'.repeat(64),
      };
      out = made;
    } else if (path === '/api/webhooks/w1' && method === 'PUT') {
      const changed: WebhookCreated = { webhook: hook, address: null, secret: 'e'.repeat(64) };
      out = changed;
    } else if (path === '/api/webhooks-setup') {
      if (method === 'PUT' && body.share)
        status = {
          ...status,
          tunnel: tunnel({
            share: body.share as WebhookTunnel['share'],
            state: 'on',
            address: 'https://red-fox.trycloudflare.com',
            reached: true,
          }),
        };
      else if (method === 'PUT') status = { ...status, ...body };
      out = status;
    } else if (path === '/api/webhooks-setup/seen') out = status = { ...status, tunnel: tunnel() };
    else if (path === '/api/webhooks/w1/show-address')
      out = { address: 'https://red-fox.trycloudflare.com/h/abcdefghijklmnopqrstuvwxyz0123456789ABCDEFG' };
    else if (path === '/api/webhooks/w1/deliveries') out = [delivery];
    else if (path === '/api/webhooks/w1/test')
      out = { ...delivery, id: 'd2', status: 'skipped', reason: 'A test from Athena: every check passed.' };
    return new Response(JSON.stringify(out), { headers: { 'content-type': 'application/json' } });
  });
});
afterEach(() => {
  act(() => unmount?.());
  vi.unstubAllGlobals();
});

async function openRoutine() {
  await act(async () => {
    unmount = mountReact(host, <Webhooks target={{ routineId: 'r1' }} name="On push" />).unmount;
  });
  await settle();
}

it("lists a routine's webhooks with what they check, and their deliveries", async () => {
  await openRoutine();
  expect(host.querySelector('.webhook-row')?.textContent).toContain('GitHub · address …k3Fq · push · asks first');
  await click('Deliveries');
  expect(host.querySelector('.webhook-delivery')?.textContent).toContain('Refused');
  expect(host.querySelector('.webhook-delivery')?.textContent).toContain('The GitHub signature is wrong.');
});

it('adds a webhook and shows its address and secret once, with where to paste them', async () => {
  list = [];
  await openRoutine();
  expect(host.textContent).toContain('No webhooks yet.');
  await click('Add webhook');
  const form = document.querySelector('.webhook-form')!;
  expect(form).toBeTruthy();
  expect((form.querySelector('input') as HTMLInputElement).value).toBe('On push webhook');
  await click('Add webhook', document.querySelector('.modal-foot')!);
  const sent = calls.find((c) => c.method === 'POST' && c.url.endsWith('/api/webhooks'))!;
  expect(sent.body).toMatchObject({ routineId: 'r1', verify: { preset: 'github' }, askFirst: true, keepBodies: true });
  expect(sent.body.secret).toBeUndefined();
  const made = document.querySelector('.webhook-made')!;
  expect(made.textContent).toContain('/h/abcdefghij');
  expect(made.textContent).toContain('f'.repeat(64));
  expect(made.textContent).toContain('Payload URL: the address');
  expect(made.textContent).toContain("This is this computer's address");
  expect(made.textContent).toContain('The secret is shown only now');
});

it('says where each sender takes the address', () => {
  expect(pasteNote({ preset: 'stripe' })).toContain('Developers › Webhooks');
  expect(pasteNote({ preset: 'token', header: 'x-token' })).toContain('x-token header');
  expect(pasteNote({ preset: 'none' })).toContain('keep it private');
});

it('runs a test through every check and says it passed', async () => {
  await openRoutine();
  await click('Send a test');
  expect(calls.some((c) => c.method === 'POST' && c.url.endsWith('/api/webhooks/w1/test'))).toBe(true);
  expect(document.getElementById('toasts')?.textContent || document.body.textContent).toContain('The test passed');
});

it('warns when a webhook is on but nothing listens', async () => {
  status = { ...status, listening: false, error: 'Port 4801 is in use. Pick another port for webhooks.' };
  await openRoutine();
  expect(host.textContent).toContain('Port 4801 is in use');
});

it('Settings › Webhooks turns receiving on and off and saves the public address', async () => {
  await act(async () => {
    unmount = mountReact(host, <WebhooksTab />).unmount;
  });
  await settle();
  expect(host.textContent).toContain('Listening on 127.0.0.1:4801, for webhooks only.');
  await click('I run my own tunnel');
  expect(host.textContent).toContain('cloudflared tunnel --url http://127.0.0.1:4801');
  const input = [...host.querySelectorAll<HTMLInputElement>('input')].find((i) => i.placeholder === 'https://…')!;
  await act(async () => {
    const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
    set.call(input, 'https://pc.tail1234.ts.net');
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await click('Save address');
  expect(calls.find((c) => c.method === 'PUT')?.body).toEqual({ publicUrl: 'https://pc.tail1234.ts.net' });
});

it('Settings › Webhooks starts a tunnel on pick, with no confirm, and shows that webhooks reach it', async () => {
  await act(async () => {
    unmount = mountReact(host, <WebhooksTab />).unmount;
  });
  await settle();
  await click('Cloudflare');
  expect(calls.find((c) => c.method === 'PUT')?.body).toEqual({ share: 'cloudflare' });
  expect(document.querySelector('.modal')).toBeNull();
  expect(host.querySelector('.tunnel-line')?.textContent).toBe('On. Webhooks reach this computer.');
  expect(host.textContent).toContain('https://red-fox.trycloudflare.com');
  expect(host.textContent).toContain('changes every time it starts');
});

it("greys out a tool that isn't installed, and says how to get it", async () => {
  status = { ...status, tunnel: tunnel({ tools: { cloudflared: false, tailscale: true } }) };
  await act(async () => {
    unmount = mountReact(host, <WebhooksTab />).unmount;
  });
  await settle();
  expect(button('Cloudflare')?.disabled).toBe(true);
  expect(button('Tailscale, public')?.disabled).toBe(false);
  expect(host.textContent).toContain('winget install --id Cloudflare.cloudflared');
});

it('tunnelLine says what the tunnel is doing', () => {
  expect(tunnelLine(tunnel()).text).toBe('Not shared by Athena.');
  expect(tunnelLine(tunnel({ state: 'starting', message: 'Tailscale needs your OK first.' })).tone).toBe('busy');
  expect(tunnelLine(tunnel({ state: 'on', reached: false, message: 'No answer.' }))).toEqual({
    text: 'No answer.',
    tone: 'warn',
  });
});

it("shows a webhook's address again, and says when the Cloudflare address changed", async () => {
  status = { ...status, tunnel: tunnel({ share: 'cloudflare', state: 'on', changed: true }) };
  await openRoutine();
  expect(host.querySelector('.webhook-moved')?.textContent).toContain('The Cloudflare address changed');
  await click('Show address');
  expect(document.querySelector('.webhook-address')?.textContent).toContain('red-fox.trycloudflare.com/h/');
  await click('Done', document.querySelector('.modal-foot')!);
  await click('Done');
  expect(calls.some((c) => c.url.endsWith('/api/webhooks-setup/seen'))).toBe(true);
  expect(host.querySelector('.webhook-moved')).toBeNull();
});

it('describes the listener in plain words', () => {
  expect(statusLine({ on: false, listening: false, port: 4801, error: null })).toMatch(/^Off/);
  expect(statusLine({ on: true, listening: false, port: 4801, error: null })).toMatch(/Starts when/);
});

it('shows the new secret once when another sender got one on Save', async () => {
  await act(async () => openWebhookForm({ routineId: 'r1' }, 'On push', hook));
  await settle();
  await click('Save', document.querySelector('.modal-foot')!);
  expect(calls.some((c) => c.method === 'PUT' && c.url.endsWith('/api/webhooks/w1'))).toBe(true);
  expect(document.querySelector('.webhook-made')?.textContent).toContain('e'.repeat(64));
});

it('Settings › Webhooks goes back to the usual port and finds a program by itself again when emptied', async () => {
  status = {
    ...status,
    port: 5000,
    portSet: 5000,
    tunnel: tunnel({
      tools: { cloudflared: false, tailscale: true },
      toolPaths: { cloudflared: '/opt/nope/cloudflared', tailscale: '' },
    }),
  };
  await act(async () => {
    unmount = mountReact(host, <WebhooksTab />).unmount;
  });
  await settle();
  const inputs = [...host.querySelectorAll<HTMLInputElement>('input')];
  const port = inputs.find((i) => i.type === 'number')!;
  const tool = inputs.find((i) => i.value === '/opt/nope/cloudflared')!;
  expect(port.value).toBe('5000');
  expect(host.textContent).toContain('empty it to look for it again');
  const empty = async (input: HTMLInputElement) =>
    act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, '');
      input.dispatchEvent(new Event('input', { bubbles: true }));
      input.dispatchEvent(new FocusEvent('focusout', { bubbles: true }));
    });
  await empty(port);
  await empty(tool);
  await settle();
  const puts = calls.filter((c) => c.method === 'PUT').map((c) => c.body);
  expect(puts).toContainEqual({ port: null });
  expect(puts).toContainEqual({ toolPaths: { cloudflared: '' } });
});

it('reads the chosen events by their commas, and by spaces where no name has any', () => {
  expect(eventNames('Push Hook, Merge Request Hook', 'gitlab')).toEqual(['Push Hook', 'Merge Request Hook']);
  expect(eventNames(' Push  Hook Tag Push Hook,, Push Hook ', 'gitlab')).toEqual(['Push Hook', 'Tag Push Hook']);
  expect(eventNames('push pull_request.opened, issues', 'github')).toEqual(['push', 'pull_request.opened', 'issues']);
  expect(eventNames('order paid, order sent', 'token')).toEqual(['order paid', 'order sent']);
  expect(eventNames('  ', 'gitlab')).toEqual([]);
});

it('puts GitLab names saved in pieces together again, when all of them fit', () => {
  expect(gitlabNames(['Push', 'Hook', 'Merge', 'Request'])).toEqual(['Push Hook', 'Merge Request Hook']);
  expect(gitlabNames(['tag', 'push', 'hook'])).toEqual(['Tag Push Hook']);
  expect(gitlabNames(['Push Hook', 'Job Hook'])).toBeNull();
  expect(gitlabNames(['Push', 'Hook', 'Tag'])).toBeNull();
  expect(gitlabNames([])).toBeNull();
});

it('saves a GitLab webhook with whole event names', async () => {
  const gitlab = (events: string[]): WebhookListing => ({ ...hook, verify: { preset: 'gitlab' }, events });
  for (const saved of [
    ['Push Hook', 'Merge Request Hook'],
    ['Push', 'Hook', 'Merge', 'Request'],
  ]) {
    calls = [];
    await act(async () => openWebhookForm({ routineId: 'r1' }, 'On push', gitlab(saved)));
    await settle();
    expect(document.body.textContent?.includes('saved in pieces')).toBe(saved.length === 4);
    await click('Save');
    expect(calls.find((c) => c.method === 'PUT')?.body.events).toEqual(['Push Hook', 'Merge Request Hook']);
    await act(() => new Promise((resolve) => setTimeout(resolve, 600)));
  }
});
