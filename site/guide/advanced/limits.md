# Known limits

What effect-trpc does not do (yet), and what to do instead.

| Limit                                                               | Instead                                                              |
| ------------------------------------------------------------------- | -------------------------------------------------------------------- |
| `httpBatchLink` batches queries, not mutations or subscriptions     | one POST each, as `httpLink`                                         |
| Headers a batched query sets apply to its whole batch               | `httpLink`, or set them from a mutation (never batched)              |
| Aborting a batched query does not stop it on the server             | `httpLink` for long queries you abort; `client.dispose()` stops all  |
| Headers and cookies are written with the first response chunk       | set them once, before the first stream element                       |
| A handler cannot set the HTTP status                                | typed errors; non-2xx is a transport failure on the client           |
| `withContext` does not apply under `localLink`                      | provide its services to the handlers of `localLink`                  |
| `onError` applies on the HTTP adapters only                         | log in a middleware for `createCaller` / `localLink`                 |
| `onError` skips invalid payloads, unknown procedures, encode errors | they reach the client as `RpcDefect` (tRPC reports `BAD_REQUEST`)    |
| Links don't reconnect subscriptions; no `tracked()` / `lastEventId` | `sub.reset()` on error; resume from your own cursor in the input     |
| Streamed (async-iterable) query results                             | a subscription                                                       |
| The router value (schemas) ships to the browser                     | keep the router module free of server code                           |
| Serverless functions cut long-lived subscriptions                   | a long-running server for WebSockets / streams                       |
| A Next.js query that fails while streaming loses its class          | `await` the prefetch on pages that show typed errors                 |
| A TanStack Start loader that throws loses the error's class         | `prefetchQuery` in the loader, narrow `query.error` in the component |
| `@tanstack/react-router-ssr-query` is untested with Start hydration | avoid running rpc data through both serializers                      |
| Next.js dev mode: HMR creates a new server per re-evaluation        | restart the dev server if a layer holds scarce resources             |

## tRPC features without an equivalent

Coming from tRPC, these have no counterpart. The [tRPC test parity table](https://github.com/rpc-effect/rpc-effect/blob/main/docs/trpc-test-parity.md)
lists every tRPC test and why it does or does not apply.

| tRPC feature                                                | Instead                                                                                                                                       |
| ----------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| Server-sent events (`httpSubscriptionLink`)                 | subscriptions stream over `httpLink` (NDJSON over one POST) or `wsLink`                                                                       |
| Subscription reconnect, `tracked()`, `lastEventId`          | `sub.reset()` on error; resume from your own cursor in the input (see the table above)                                                        |
| `FormData` inputs and file uploads                          | payloads are Schema-encoded JSON: upload files to their own route or storage and pass the id; small binaries as `Schema.Uint8ArrayFromBase64` |
| `responseMeta`                                              | `HttpContext.setHeader` / `appendHeader` / `setCookie` ([request, response, context](../server/http-context)); no status codes                |
| `errorFormatter`                                            | put the fields clients need on your `Schema.TaggedError` classes; log with `onError`                                                          |
| zod, valibot, yup, arktype and other validators             | Effect Schema only: write the payload as a `Schema`                                                                                           |
| GET queries (`methodOverride`, HTTP caching of queries)     | every call is a POST: cache in TanStack Query, or put a GET route of your own in front                                                        |
| Request de-duplication (`dedupeLink`)                       | TanStack Query de-duplicates queries by key                                                                                                   |
| Express, Fastify, AWS Lambda and standalone HTTP/2 adapters | `toWebHandler` returns a fetch handler (`Request` → `Response`) most runtimes accept; `@rpc-effect/server/node` on Node                       |

## Defaults worth knowing

- Serialization is `ndjson` everywhere (HTTP and WebSocket, server and client). A client using
  `json` against a default server fails.
- Middleware added later runs first.
- `HttpContext` setters do nothing outside HTTP (and over a WebSocket); invalid input dies
  everywhere.
- Servers always run with `disableFatalDefects: true`.
- Clients connect lazily, on the first call.

## What the tests cover, and what they do not

The adapters are unit-tested with Web `Request`s, jsdom, React Testing Library and a real TanStack
router, and each one also runs inside a real app, driven by Playwright against the production build
(see [`examples/`](https://github.com/rpc-effect/rpc-effect/tree/main/examples)):

- **Next.js**: `next start`, Chromium.
- **TanStack Start**: the built output served by `vp preview` (the Vite preview server), Chromium.
  Start has no standalone Node server without an extra dependency, so a real deployment target is
  not exercised.
- **Electron**: the built main process, preload and renderer, launched with Playwright's
  `_electron`. On Linux CI the OS-level renderer sandbox state is not asserted (Electron reports it
  only on macOS and Windows).

Not covered: other browsers (Chromium only), serverless platforms, and production deployments of
Start. Report issues you find in a real app.
