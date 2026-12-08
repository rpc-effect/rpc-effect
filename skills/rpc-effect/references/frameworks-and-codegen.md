# Frameworks, Codegen, and Testing (`@rpc-effect/*`)

Disclosed reference for [`SKILL.md`](../SKILL.md). Consult the relevant section when setting up a framework adapter, schema codegen, or tests.

## Next.js App Router (`@rpc-effect/next`)

- **Route handler:** `createRouteHandler(router, { handlers, path: '/api/rpc' })` in `app/api/rpc/[[...rpc]]/route.ts` — export `{ GET, POST }` (`GET` answers `405`; every call is `POST`). `path` defaults to `/api/rpc` and must match the route mount.
- **Client provider:** `createNextRpcClient(router)` in a `'use client'` module gives `{ RpcProvider, useRpc, useRpcClient, HydrationBoundary }`.
- **RSC prefetch & hydration:** `createRscHelpers(router, { handlers }, { HydrationBoundary })` gives `{ getQueryClient, rpc, prefetch, HydrateClient, caller }`. Wrap client trees in `<HydrateClient>` so `Schema.Class` instances and `Schema.TaggedError`s survive the RSC → client JSON boundary.
- **Gotcha (streaming SSR errors):** `prefetch(...)` is fire-and-forget (`void`); a query that fails while streaming loses its error class instance. Call `await getQueryClient().prefetchQuery(rpc.x.queryOptions(...))` when the page branches on typed errors so the failure settles before dehydration.
- **Server actions:** `createServerActionCaller(router, { handlers })` in a `'use server'` file builds actions that accept Flight-sendable encoded inputs and resolve an encoded `Exit`; consume them in client components with `useServerAction` (or `unwrapActionResult` / `decodeActionResult`).

## TanStack Start (`@rpc-effect/start`)

- **Server route:** `createStartHandler(router, { handlers, path: defaultStartPath })` handles RPC POSTs at `/api/rpc`.
- **Isomorphic client:** `createIsomorphicClient(router, { server: { handlers }, client: { url } })` runs `localLink` on the server and `httpLink` / `httpBatchLink` in the browser.
- **Router hydration:** Use `createStartHelpers` + `createStartHydration` to dehydrate/hydrate Query data through Effect Schema codecs. Avoid running `@rpc-effect/*` data through `@tanstack/react-router-ssr-query` at the same time (double serialization).
- **Gotcha (loader errors):** Throwing a typed error from a Start loader loses its class instance; call `prefetchQuery` in the loader and narrow `query.error._tag` in the component.

## Electron (`@rpc-effect/electron`)

Import from the process-specific entry points (never the root barrel in app bundles):

- Main process: `@rpc-effect/electron/main` (`MainRpcServer`)
- Preload script (zero Effect runtime): `@rpc-effect/electron/preload` (`installPreloadBridge`)
- Renderer: `@rpc-effect/electron/renderer` (`rendererLink` → `createClient`)

Traffic flows over one `MessagePort` per renderer client with full subscription streaming and abort/interruption propagation.

## Schema codegen (`@rpc-effect/codegen`)

Write routers with `Procedure` (`Procedure.input(...).query(handler)`) without manual `.output(...)` / `.error(...)`, and let the TypeScript 7 checker generate schemas:

- `router.gen.ts` — server overlay (`Router.withSchemas(AppRouter, { ... })`); import on the server.
- `router.client.gen.ts` — handler-free client contract with a compile-time parity check; import in browser/client bundles so server code never leaks.
- CLI: `effect-trpc-codegen src/router.ts`, `--watch` for dev, `--check` for CI.
- Bundlers: `@rpc-effect/codegen/vite` (also `/rollup`, `/rolldown`, `/webpack`, `/rspack`, `/rsbuild`, `/esbuild`, `/farm`, `/bun`) and `@rpc-effect/codegen/loader` for Next.js Turbopack.
- Non-schema errors (e.g., `Data.TaggedError`) are intentionally excluded from the generated contract and surface on clients as `RpcDefect`.

## Testing (`@rpc-effect/test-utils`)

- **`testServerAndClient` / `withTestServer`:** Real Node HTTP server + real client; proves serialization, `Schema.Class` revival, `HttpContext`, headers, and typed errors crossing the wire.
- **`testWebHandler`:** Fetch handler without opening a port; still exercises full serialization.
- **`testCaller`:** In-process handler/middleware tests without transport or codecs.
- Dispose harnesses with `await using` or `withTestServer`. Pair every typed-error claim with a `.test-d.ts` type assertion (`expectTypeOf`).
