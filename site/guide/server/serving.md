# Serving over HTTP

Pick the adapter by where the server runs. All of them take the same `handlers` layer and the same
options, and all run `effect/rpc`'s `RpcServer` with `protocol: "http"` (unless you ask for a
WebSocket) and `disableFatalDefects: true`.

| Where                                                    | Adapter                                      | Returns                           |
| -------------------------------------------------------- | -------------------------------------------- | --------------------------------- |
| a fetch-compatible runtime: Next.js, Start, and others   | `toWebHandler(router, options)`              | `Promise<{ handler, dispose }>`   |
| a standalone Node process                                | `serve(router, options)` from `/node`        | `Layer`                           |
| tests and scripts on Node                                | `runServer(router, options)` from `/node`    | `Promise<{ url, port, dispose }>` |
| one route of an Effect HTTP app, or a WebSocket endpoint | `layerHttp(router, options)` (`toHttpLayer`) | `Layer` needing `HttpRouter`      |

## Fetch handler

<<< @/snippets/server/serving.ts#web

The handler layer is built eagerly: the promise rejects if it fails to build. One layer serves every
request until `dispose()`.

The handler speaks standard `Request` and `Response`, so any fetch-compatible runtime can host it.
It is tested on Node (directly, and inside Next.js and TanStack Start). Bun, Deno, Cloudflare
Workers and Hono are expected to work through it, but CI does not cover them.

## Node

<<< @/snippets/server/serving.ts#node

`@effect/platform-node` is an optional peer of `@rpc-effect/server`: only `@rpc-effect/server/node`
imports it, and the main entry stays platform-neutral.

## Inside an Effect HTTP app

<<< @/snippets/server/serving.ts#layer

## WebSocket endpoint

<<< @/snippets/server/serving.ts#websocket

Clients connect with [`wsLink`](../client/links#websocket).

## Options

| Option                    | Default       | Applies to            | Notes                                                                                     |
| ------------------------- | ------------- | --------------------- | ----------------------------------------------------------------------------------------- |
| `handlers`                | required      | all                   | handlers plus middleware implementations, no requirements left (optional for `layerHttp`) |
| `path`                    | `"/rpc"`      | all                   | must equal the pathname requests arrive at, else `404`                                    |
| `serialization`           | `"ndjson"`    | all                   | must match the client: see [serialization](./serialization)                               |
| `concurrency`             | `"unbounded"` | all                   | maximum requests handled at once                                                          |
| `disableTracing`          | `false`       | all                   | turns off the spans `RpcServer` creates per request                                       |
| `spanPrefix`              | —             | all                   | prefix of those span names                                                                |
| `onError`                 | —             | all                   | failed-call hook: [report failures](./http-context#report-failures)                       |
| `maxBodySize`             | unlimited     | HTTP                  | bytes per request body; over it: `413` ([limits](#request-size-limits))                   |
| `maxBatchSize`            | unlimited     | HTTP                  | calls per request (an `httpBatchLink` batch); over it: `413`                              |
| `protocol`                | `"http"`      | `layerHttp`           | `"websocket"` for `wsLink`                                                                |
| `port`, `host`            | —             | `serve`, `runServer`  | port `0` picks a free port                                                                |
| `gracefulShutdownTimeout` | 20s / 1s      | `serve` / `runServer` | how long shutdown waits before interrupting requests                                      |

## Request size limits

Effect's HTTP server reads request bodies without a cap, and neither option has a default: set them
on any endpoint reachable from untrusted clients.

<<< @/snippets/server/serving.ts#limits

- `maxBodySize`: a request whose `content-length` is over the limit is answered `413` before its
  body is read. A body without `content-length` (chunked) is read only up to the limit and refused
  as soon as it passes it, so it is never buffered whole.
- `maxBatchSize`: counts the calls in one `POST`. A request with more is answered `413` and none of
  its calls runs. `httpLink` sends one call per request; set `httpBatchLink`'s `maxItems` at or
  below the limit.
- Refusals carry a JSON body `{ _tag, message }` (`_tag` is `PayloadTooLarge` or `BatchTooLarge`).
  The client rejects every call of the request with `RpcTransportError`, `status: 413` and
  `reason: "PayloadTooLarge"`; `message` holds the server's explanation.
- Both are HTTP-only. `413` (Content Too Large) is used for batches too: the request is valid but
  larger than the server accepts, and clients and proxies already treat `413` as "do not retry
  unchanged".
- The Next.js and TanStack Start handlers take the same options.

## Protocol version

The wire format between `@rpc-effect/client` and `@rpc-effect/server` changes only in a major
release, and client and server must share a major version. The protocol version header enforces
that:

- `httpLink` and `httpBatchLink` send `x-rpc-effect-protocol: 1` (`PROTOCOL_VERSION` and
  `PROTOCOL_VERSION_HEADER` from `@rpc-effect/core`). `wsLink` sends it as a query parameter of
  the same name, because browsers cannot set WebSocket headers.
- A request without the header is accepted (curl, third-party callers, older clients).
- A request with another version is answered `400` with the server's version in the same header
  and a JSON body naming both versions; no handler runs. The client rejects the call with
  `RpcTransportError`, `status: 400` and `reason: "ProtocolVersionMismatch"`.
- Over WebSocket the upgrade is refused with `400`; the browser does not expose that status, so
  `wsLink` calls fail with an `RpcTransportError` without `reason`.
- Electron's `rendererLink` states the version in its connect message; `MainRpcServer` refuses a
  different one (see [Electron](../frameworks/electron)). `localLink` runs in-process and needs no
  check.

A cross-origin client needs `x-rpc-effect-protocol` in the server's
`Access-Control-Allow-Headers` and `Access-Control-Expose-Headers` (see [Security](../advanced/security#cors)).

::: warning Gotchas

- `path` is the full pathname. A Next.js route at `app/api/rpc/[[...rpc]]/route.ts` needs
  `path: "/api/rpc"`.
- `dispose()` interrupts in-flight requests (their `Exit` is an interruption) and runs the layer's
  finalizers. Later requests answer `503`.
- Clients need an absolute URL: `http://localhost:3000/rpc`, not `/rpc`.

:::

See also: [`toWebHandler`](/api/server#towebhandler), [`layerHttp`](/api/server#layerhttp),
[`serve`](/api/server-node#serve), [`runServer`](/api/server-node#runserver).
