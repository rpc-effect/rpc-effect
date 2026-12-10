# Security

What the wire protocol already protects against, and what an app exposed to browsers or the
internet still has to configure.

## What every request looks like

Every call is an HTTP `POST` to one endpoint (`/rpc` by default) with a JSON body:
`application/x-ndjson` by default, `application/json` with `serialization: "json"`. `httpLink`
and `httpBatchLink` also send the `x-rpc-effect-protocol` header. `GET` requests are not served;
a WebSocket endpoint (`protocol: "websocket"`) is the exception.

## CSRF with cookie authentication

Bearer tokens read from a header (as in [Authentication](./auth)) are not exposed to CSRF: a
foreign page cannot make the browser add them. Cookies are, and the JSON content type alone does
not protect them:

- A cross-origin `fetch` with a JSON content type or a custom header triggers a CORS preflight;
  without CORS headers allowing it, the browser never sends the `POST`.
- But the server parses the body whatever its `content-type`. A cross-site HTML form with
  `enctype="text/plain"`, or a `fetch(..., { mode: 'no-cors' })` with a `text/plain` body, is a
  "simple" request: no preflight, cookies attached, and a crafted body is a valid call. The
  attacker cannot read the response, but the call runs.

So with cookie sessions:

- set session cookies with `SameSite=Lax` (or `Strict`), `Secure` and `HttpOnly`;
- serve the app and the endpoint from the same origin when you can;
- before the rpc server runs, refuse foreign `Origin` headers and bodies that are not JSON.

<<< @/snippets/advanced/security.ts#origin

The checks run before the rpc server, so a refused request never reaches a handler. The same rules
fit an Effect `HttpRouter` middleware or your framework's middleware (Next.js `middleware.ts`,
a TanStack Start request middleware).

## CORS

Only configure CORS when the client really runs on another origin. List the allowed origins
explicitly; never answer `Access-Control-Allow-Origin: *` together with credentials. Allow the
headers the client sends: `content-type`, the headers of your `headers` option (`authorization`,
...) and `x-rpc-effect-protocol`. Expose `x-rpc-effect-protocol` too
(`Access-Control-Expose-Headers`): the client reads it from a refused response to report
`ProtocolVersionMismatch`.

<<< @/snippets/advanced/security.ts#cors

CORS decides whether the page may read the response, not whether the call runs: refuse unknown
origins before calling the handler, as above.

## Request size limits

No limit applies unless you set one. Set both on an endpoint reachable from untrusted clients:

| Option         | Unit             | Over the limit                                                    |
| -------------- | ---------------- | ----------------------------------------------------------------- |
| `maxBodySize`  | bytes            | `413`, before any handler runs; the body is not read past the cap |
| `maxBatchSize` | calls per `POST` | `413`, before any call of the batch runs                          |

The client rejects every call of a refused request with `RpcTransportError`, `status: 413` and
`reason: "PayloadTooLarge"`. Keep `httpBatchLink`'s `maxItems` at or below `maxBatchSize`. See
[Serving over HTTP](../server/serving#request-size-limits).

The limits apply to the HTTP protocol. For a WebSocket endpoint, cap the frame size in the
WebSocket server or the proxy in front of it.

## Defects do not leak stacks

A defect (`Effect.die`, a thrown exception) reaches the client as `RpcDefect` with the defect's
`name` and `message` only: stack traces and other properties stay on the server. The message does
cross the wire, so do not put secrets in error messages, and use `onError` to log the full cause
server-side ([report failures](../server/http-context#report-failures)). Typed errors are encoded
with their schema, so only the fields you declare are sent.

## Protocol version

Servers refuse clients that speak another version of the wire protocol (`400`, `reason:
"ProtocolVersionMismatch"` on the client). This is a compatibility check, not a security control:
callers that send no version are accepted. See
[Protocol version](../server/serving#protocol-version).
