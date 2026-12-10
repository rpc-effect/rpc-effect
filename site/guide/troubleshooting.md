# Troubleshooting

Common failures, the message you see, and the fix. Compile errors come first: most mistakes are
caught there.

## Compile errors

### `procedure '<path>' has no output schema`

```txt
procedure 'post.byId' has no output schema (its output is inferred from the handler): serve the
router.gen.ts router that …
```

A `Procedure` router without `.output(...)` infers its output from the handler's type, and a type
cannot be sent over the wire. `Handlers.make`, `flat`, `fromService` and `fromProcedures` reject
such a router at compile time and name every path.

- Run the [codegen](./advanced/codegen) and serve the generated `router.gen.ts`, not the authored
  `router.ts`.
- Or give the procedure an output schema: `.output(Post)`.

If the check was cast away, the call fails at runtime instead, as an `RpcDefect` whose message
says `this procedure has no output schema`.

### The layer requires `Handlers.ServicesLostToAny<'<path>'>`

A handler's services were inferred as `any`, so the compiler could not track what it needs. The
usual cause is a data-first `Effect.catchTag` returned directly from a handler: Effect infers the
services of its unused argument from the handler's expected return type. Serving the layer fails to
compile and names the handler.

```ts
// before: services lost to `any`
byId: ({ id }) => Effect.catchTag(load(id), 'NotFound', fallback),
// after
byId: ({ id }) => load(id).pipe(Effect.catchTag('NotFound', fallback)),
```

Annotating the handler's return type works too. See [handlers](./server/handlers).

### A requirement is missing at `toWebHandler`, `createCaller` or `serve`

The adapter needs a layer with no requirements left. What is missing is in the error:

- a middleware tag: merge its implementation in, `Layer.mergeAll(HandlersLive, AuthLive)`;
- a service a handler `yield*`s: provide it to the handlers layer, provide it from a middleware, or
  use `Handlers.withContext` (see [middleware](./server/middleware)).

### `procedure '<path>' has no handler`

`Handlers.fromService` and `fromProcedures` take procedures built with `Procedure`, which carry
their handler. A `query({...})` definition has none. Build it with `Procedure`, or implement the
router with `Handlers.make`.

### TS2589: type instantiation is excessively deep

`ReturnType<typeof createClient>` and `ReturnType<typeof Handlers.make>` are not instantiated, and
both functions are overloaded. Use the named types instead: `Client<R>`, `Handlers.Provides<R>`,
`Handlers.Requirements<R>`.

### `Client<typeof AppRouter>` is a type error

For a [router service](./concepts/router-services), the class is not a router type. Write
`Client<Router.Of<typeof AppRouter>>` (the same goes for `Caller`, `RpcOptionsProxy`,
`ServerActionCaller`, `StartHelpers`). Functions such as `createClient` take the class itself.

### `@effect/rpc` or `Context.Tag` cannot be found

Those are Effect v3 APIs. rpc-effect is built on Effect v4: import from `effect/rpc` and
`effect/http`, and declare services with `Context.Service`.

## Runtime errors

### `httpLink: url must be an absolute URL`

Links do not resolve relative URLs. Pass `http://localhost:3000/rpc`, not `/rpc`. In the browser,
build it from the page origin:

```ts
const url = new URL('/rpc', location.origin).href;
```

On the server (SSR), pass an absolute URL too. The Next.js client falls back to
`localhost:$PORT`, which is wrong behind a proxy; the TanStack Start browser client needs
`PUBLIC_URL` or `serverOrigin` in production. See [Next.js](./frameworks/next) and
[TanStack Start](./frameworks/start).

### Every call fails with `RpcTransportError` (404)

The server answers `404` when a request arrives at a pathname other than its `path` option. `path`
is the full pathname: a route mounted at `/api/rpc` needs `path: '/api/rpc'`. See
[serving](./server/serving).

### Every call fails after changing `serialization`

Client and server must use the same serialization. Both default to `"ndjson"`. Change it on both
sides or neither. See [serialization formats](./server/serialization).

### Class instances arrive as plain objects, dates as strings

A value crossed a boundary that does not know your schemas: `JSON.stringify`, TanStack's own
`dehydrate` / `HydrationBoundary`, a TanStack Start loader's return value, or Next.js' Flight
serializer.

- SSR: use the hydration helpers made for the router, `createHydrationHelpers(appRouter)` (or the
  Next.js / Start helpers that wrap them). See [SSR hydration](./react-query/hydration).
- Your own boundary (a cache, a queue, `postMessage`): encode and decode with `Codecs`. See
  [schemas](./concepts/schemas#codecs-for-your-own-boundaries).
- TanStack Start loaders: `await` `ensureQueryData` / `prefetchQuery` instead of returning rpc
  data.
- Next.js server actions: pass the plain fields object, not a `Schema.Class` instance.

### Two copies of `effect`

Symptoms: type errors between `Effect`, `Layer` or `Schema` types that look identical, often
reading `Two different types with this name exist, but they are unrelated`, or values that behave
differently in your code and in the library.

The cause is two installed versions of `effect`, one used by your code and one by an
`@rpc-effect/*` package. `effect` is a peer dependency, so your app should hold exactly one copy:

```sh
pnpm why effect   # or: npm ls effect
pnpm dedupe
```

If a range still forces two versions, align the ranges, or pin one with your package manager's
`overrides`. Check [supported versions](./versioning#supported-versions) for the range rpc-effect
needs.

### Defects close every call on a connection, or the server speaks WebSocket

You called `RpcServer.layerHttp` from `effect/rpc` directly. Its default protocol is WebSocket, and
it treats defects as fatal to the connection. Use `layerHttp` from `@rpc-effect/server`, which sets
both, or pass them yourself:

```ts
RpcServer.layerHttp({ group, path: '/rpc', protocol: 'http', disableFatalDefects: true });
```

See [defects](./advanced/defects#why-servers-disable-fatal-defects).

### `wsLink` cannot connect

`toWebHandler` serves HTTP only. Serve a WebSocket endpoint with
`layerHttp(router, { protocol: 'websocket' })`. See [live data](./advanced/live-data).

### Calls that need a `withContext` service die in-process

The HTTP adapters and `createCaller` apply `Handlers.withContext`; `localLink` does not. Neither do
the helpers built on it: the Next.js RSC helpers (`createRscHelpers`) and the TanStack Start
in-process clients (`createServerClient`, `createIsomorphicClient`). Provide those services to the
handlers layer you give them.

### Electron: calls time out with `RpcTransportError`

The window loaded before `await MainRpcServer.run(...)`: `ipcMain` drops ports posted before its
listener exists. Run the server first, then load the window. See
[Electron](./frameworks/electron#failure-modes).

## SSR and hydration

### Next.js: a typed error arrives as a plain `Error`

A query that fails while the page streams loses its class. `await` the prefetch
(`await getQueryClient().prefetchQuery(...)`) on pages that render typed errors. See
[Next.js](./frameworks/next#streaming-and-typed-errors).

### The client refetches everything after hydration

The query keys on the server and the client differ. Set the same `keyPrefix` on both sides
(`createRscHelpers` and `createNextRpcClient`, or `createHydrationHelpers` and the options proxy),
or on neither.

### Data from one request shows up in another

A `QueryClient` created at module level on the server is shared by every request. Create one per
request: `getQueryClient()` from `createRscHelpers` in Next.js, inside `getRouter()` in TanStack
Start.

### TanStack Start: a loader's thrown error loses its class

Errors a loader throws go through Start's serializer, which does not know your schemas. Call
`prefetchQuery` in the loader and narrow `query.error` in the component. See
[TanStack Start](./frameworks/start#typed-errors).

## Still stuck

- [Known limits](./advanced/limits) lists what rpc-effect does not do.
- The `## For AI agents` section of each package README lists its common mistakes.
- Open an issue with the message, the versions of `effect` and `@rpc-effect/*`, and a reproduction:
  [rpc-effect/rpc-effect](https://github.com/rpc-effect/rpc-effect/issues).
