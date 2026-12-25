// Typed calls to the routes that moved to oRPC (shared/api/): rpc.taskBoard.addTag({ projectId, name }).
// Each one is sent the way api() sends a request, to the same address, and fails the same way: an Error with
// the server's own words and the HTTP status.
import { createORPCClient } from '@orpc/client';
import type { RouterContract, RouterContractClient } from '@orpc/contract';
import { OpenAPILink } from '@orpc/openapi/fetch';
import { contract } from '../../shared/api/index.ts';
import { requestHeaders, serverUrl } from './connection.ts';

/** A refused call as api() throws it: an Error with the server's { error } words (oRPC's when it gave none) and its
 *  `status`. */
function refusal(body: unknown, status: number, fallback: () => Error): Error {
  const said = body && typeof body === 'object' && 'error' in body ? body.error : undefined;
  const message = typeof said === 'string' && said ? said : fallback().message;
  return Object.assign(new Error(message), { status });
}

// The answer is read like api() reads it: JSON whatever its content type says. (The routes always say JSON, so
// only a short answer without it, an empty one or a plain "Not found", is read twice.) A stream (the chats'
// runs) is handed on as it comes.
async function asJson(res: Response): Promise<Response> {
  const type = res.headers.get('content-type') || '';
  if (type.includes('json') || type.includes('event-stream')) return res;
  const text = await res.text();
  try {
    JSON.parse(text);
  } catch {
    return new Response(text, { status: res.status, statusText: res.statusText, headers: res.headers });
  }
  const headers = new Headers(res.headers);
  headers.set('content-type', 'application/json');
  return new Response(text, { status: res.status, statusText: res.statusText, headers });
}

/** A typed client for a contract (the app's is `rpc`). at: '/p/<project>' to run calls in a project that
 *  isn't open (projectAt() in connection.ts), '' for the open one. */
export function rpcClient<C extends RouterContract>(c: C, at = ''): RouterContractClient<C> {
  return createORPCClient(
    new OpenAPILink(c, {
      url: `/api${at}` as `/${string}`,
      headers: requestHeaders,
      // fetch(address, { method, headers, body }) like api(): requests look the same to the server and to tests
      fetch: async (url, { method, headers, body, signal }) =>
        asJson(
          await fetch(serverUrl(url), { method, headers: Object.fromEntries(new Headers(headers)), body, signal }),
        ),
      errorResponseBodyDecoder: (body, response, fallback) => refusal(body, response.status, fallback),
    }),
  );
}

export const rpc = rpcClient(contract);

const elsewhere = new Map<string, typeof rpc>();
/** The calls, run in the project `at` names ('/p/<project>', from projectAt()); '' is the open project's: rpc. */
export function rpcAt(at: string): typeof rpc {
  if (!at) return rpc;
  let client = elsewhere.get(at);
  if (!client) elsewhere.set(at, (client = rpcClient(contract, at)));
  return client;
}
