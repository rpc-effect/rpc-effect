import { PROTOCOL_VERSION_HEADER } from '@rpc-effect/core';
import { toWebHandler } from '@rpc-effect/server';

import { appRouter } from '@/router';
import { ServerLive } from '@/server';

// #region origin
// Refuse requests sent by pages of other origins. Browsers set `Origin` on every cross-origin
// POST (and on same-origin POSTs in current browsers); server-to-server callers send none.
const { handler } = await toWebHandler(appRouter, {
  handlers: ServerLive,
  path: '/api/rpc',
  maxBodySize: 1024 * 1024,
  maxBatchSize: 20,
});

const allowedOrigins = new Set(['https://app.example.com']);

export const POST = (request: Request): Promise<Response> => {
  const origin = request.headers.get('origin');
  if (origin !== null && !allowedOrigins.has(origin)) {
    return Promise.resolve(new Response('Forbidden origin', { status: 403 }));
  }
  // The rpc server parses the body whatever its content type. Requiring the JSON types the
  // links send turns a cross-site form or `no-cors` fetch (text/plain) into a refused request.
  const type = request.headers.get('content-type') ?? '';
  if (!/^application\/(x-)?(nd)?json\b/i.test(type)) {
    return Promise.resolve(new Response('Unsupported content type', { status: 415 }));
  }
  return handler(request);
};
// #endregion origin

// #region cors
// A client on another origin (https://app.example.com calling https://api.example.com).
const corsHeaders = (origin: string): Record<string, string> => ({
  'access-control-allow-origin': origin, // never `*` together with credentials
  'access-control-allow-credentials': 'true', // only when the client sends cookies
  'access-control-allow-methods': 'POST',
  // `content-type` is application/ndjson or application/json: a preflight always happens.
  'access-control-allow-headers': `content-type, authorization, ${PROTOCOL_VERSION_HEADER}`,
  // The client reads it from a refused response to report `reason: "ProtocolVersionMismatch"`.
  'access-control-expose-headers': PROTOCOL_VERSION_HEADER,
  vary: 'Origin',
});

export const cors = async (request: Request): Promise<Response> => {
  const origin = request.headers.get('origin');
  if (origin === null) return handler(request); // not a browser
  // CORS only hides the response: refuse other origins before the call runs.
  if (!allowedOrigins.has(origin)) return new Response('Forbidden origin', { status: 403 });
  if (request.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: corsHeaders(origin) });
  }
  const response = await handler(request);
  const headers = new Headers(response.headers);
  for (const [name, value] of Object.entries(corsHeaders(origin))) headers.set(name, value);
  return new Response(response.body, { status: response.status, headers });
};
// #endregion cors
