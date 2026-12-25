// The routes that moved to oRPC (shared/api/, server/api/), at the addresses they always had.
// server/index.ts hands each /api/ request here after its security checks; one that isn't an oRPC route comes
// back unmatched with its body unread, and the old routes take it.
import type http from 'node:http';
import { COMMON_ERROR_STATUSES, ORPCError, ValidationError } from '@orpc/server';
import type { AnyRouter, StandardBodyHint, StandardLazyRequest } from '@orpc/server';
import { RequestLimitHandlerPlugin } from '@orpc/server/plugins';
import { OpenAPIHandler } from '@orpc/openapi/node';
import { apiRouter } from './api/index.ts';
import { activeProject } from './store.ts';
import { VIDEO_MAX } from './projects.ts';

/** The most a JSON body may be, here and in the old routes. */
export const JSON_LIMIT = 25 * 1024 * 1024;

// oRPC answers an error with the status its code stands for. Every status a handler may refuse with (400–599) has a
// code: oRPC's own, or HTTP_<status> for one it has no name for.
const CODES = new Map<number, string>(Object.entries(COMMON_ERROR_STATUSES).map(([code, status]) => [status, code]));
for (let status = 400; status < 600; status++) if (!CODES.has(status)) CODES.set(status, `HTTP_${status}`);
export const ERROR_STATUSES: Record<string, number> = Object.fromEntries(
  [...CODES].map(([status, code]) => [code, status]),
);

/** What a handler threw, as the old routes answer it: its own `status` (400–599) and message, else a 500. */
export function rpcError(e: unknown): ORPCError<string, unknown> {
  if (e instanceof ORPCError) return e;
  const status =
    e && typeof e === 'object' && 'status' in e && typeof e.status === 'number' && e.status >= 400 && e.status < 600
      ? e.status
      : 500;
  if (status === 500) console.error(e);
  const message = (e instanceof Error && e.message) || String(e);
  return new ORPCError(CODES.get(status) ?? 'INTERNAL_SERVER_ERROR', { message, cause: e });
}

/** The words an error is answered with. A failed input check says what was wrong; schemas word theirs plainly. */
export function rpcErrorMessage(e: ORPCError<string, unknown>): string {
  if (e.cause instanceof ValidationError) return e.cause.issues[0]?.message || e.message;
  // (a body that doesn't parse: the old routes' words, not oRPC's)
  if (e.cause instanceof SyntaxError) return 'Body must be JSON';
  return e.message;
}

/** The body as the old routes read it: none is {}, and one that is there must be a JSON object (or list), not
 *  null, a bare number or string, or a file. */
function oldBody(request: StandardLazyRequest): StandardLazyRequest {
  let read: Promise<unknown> | undefined;
  const body = async (hint: StandardBodyHint | undefined): Promise<unknown> => {
    // (one that doesn't say what it is was always read as JSON)
    const b = await request.resolveBody(hint ?? (request.headers['content-type'] ? undefined : 'json'));
    // Another project opened while the body came in: the change was for the one the page showed, so it isn't made
    // (index.ts checks this as the request arrives; a project route, or one that names its project, has its own)
    const page = request.headers['x-dash-project'];
    if (
      request.method !== 'GET' &&
      typeof page === 'string' &&
      page &&
      !/^\/api\/(projects|p\/)/.test(request.url) &&
      page !== activeProject().id
    )
      throw new ORPCError('CONFLICT', {
        message: 'Another project was opened meanwhile. Nothing was changed; try again.',
      });
    if (b === undefined) return {};
    if (b === null || typeof b !== 'object' || b instanceof Blob || b instanceof ReadableStream)
      throw new ORPCError('BAD_REQUEST', { message: 'Body must be a JSON object' });
    return b;
  };
  return { ...request, resolveBody: (hint) => (read ??= body(hint)) };
}

// (an event iterator: oRPC sends it as text/event-stream)
const isStream = (body: unknown): boolean => typeof body === 'object' && body !== null && Symbol.asyncIterator in body;

/** Answers a router's procedures the way the old routes answer: JSON, never cached, errors as { error }.
 *  maxBodySize: JSON_LIMIT, unless a test wants less. */
export function rpcHandler(router: AnyRouter, maxBodySize = JSON_LIMIT): OpenAPIHandler<Record<never, never>> {
  return new OpenAPIHandler(router, {
    plugins: [
      new RequestLimitHandlerPlugin({
        maxBodySize,
        error: () => new ORPCError('PAYLOAD_TOO_LARGE', { message: 'Too large' }),
      }),
    ],
    errorStatuses: ERROR_STATUSES,
    // (a sign of life every 5 seconds while a stream has nothing to say)
    sendStandardResponse: { eventStream: { keepAlive: { interval: 5000 } } },
    clientInterceptors: [
      async ({ next }) => {
        try {
          return await next();
        } catch (e) {
          throw rpcError(e);
        }
      },
    ],
    // (around everything, so error answers get it too)
    routingInterceptors: [
      async ({ next, request, ...rest }) => {
        // (the body is read only once a route matches: one that isn't ours keeps its body unread)
        const result = await next({ ...rest, request: oldBody(request) });
        if (!result.matched) return result;
        const headers = { ...result.response.headers, 'cache-control': 'no-store' };
        // a stream (the chats' runs, the Brain's answer) goes out as it is written, even through a proxy that
        // would otherwise hold it back (nginx)
        const streamed = isStream(result.response.body) ? { 'x-accel-buffering': 'no' } : {};
        return { ...result, response: { ...result.response, headers: { ...headers, ...streamed } } };
      },
    ],
    errorResponseBodyEncoder: (e) => ({ error: rpcErrorMessage(e) }),
  });
}

const handler = rpcHandler(apiRouter);

/** The most a project background's body may be: a video at its limit as base64, and a little more. Only that route
 *  takes more than JSON_LIMIT. */
export const BACKGROUND_BODY_LIMIT = Math.ceil(VIDEO_MAX / 3) * 4 + 1024 * 1024;
const backgroundHandler = rpcHandler(
  { projects: { setBackground: apiRouter.projects.setBackground } },
  BACKGROUND_BODY_LIMIT,
);

/** Answers the request if it is an oRPC route. `prefix` is what comes before the route's own path:
 *  '/api', or '/api/p/<project>' for a request run in a project that isn't open. */
export async function handleRpc(
  req: http.IncomingMessage,
  res: http.ServerResponse,
  prefix: `/${string}`,
): Promise<boolean> {
  // (a request it doesn't match keeps its body unread for the next)
  if ((await backgroundHandler.handle(req, res, { prefix, context: {} })).matched) return true;
  const { matched } = await handler.handle(req, res, { prefix, context: {} });
  return matched;
}
