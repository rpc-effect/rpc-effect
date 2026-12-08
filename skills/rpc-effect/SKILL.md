---
name: rpc-effect
description: Build, configure, debug, or migrate TypeScript apps using `@rpc-effect/*` packages (`core`, `server`, `client`, `tanstack-react-query`, `next`, `start`, `electron`, `codegen`, `test-utils`) with Effect v4. Use whenever defining RPC procedures/routers, serving Effect RPC handlers, calling clients/links, wiring TanStack React Query, setting up SSR hydration, or migrating from tRPC.
---

# Using `@rpc-effect/*` (effect-trpc) with Effect v4

End-to-end typed RPC built directly on Effect v4's `effect/rpc` and `effect/http`.

For full package APIs or guides beyond this skill, fetch the live LLM docs:

- Index: `https://rpc-effect.vercel.app/llms.txt`
- Per-package bundles: `https://rpc-effect.vercel.app/llms/<pkg>.txt` (`core`, `server`, `client`, `tanstack-react-query`, `next`, `start`, `electron`, `codegen`, `test-utils`)
- Complete guide + API: `https://rpc-effect.vercel.app/llms-full.txt`

## Pick the package by job

| Job                                                                                                              | Package                                                                  |
| ---------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------ |
| Declare procedures, routers, `HttpContext`, codecs, error model                                                  | `@rpc-effect/core`                                                       |
| Implement handlers (`Handlers.make`), fetch adapter (`toWebHandler`), caller                                     | `@rpc-effect/server` (`/node` for Node HTTP)                             |
| Typed Promise / Effect client and links (`httpLink`, `httpBatchLink`, `wsLink`, `splitLink`, `localLink`)        | `@rpc-effect/client`                                                     |
| React hooks & TanStack Query options (`createRpcContext`, `createRpcOptionsProxy`, `useSubscription`, hydration) | `@rpc-effect/tanstack-react-query`                                       |
| Next.js App Router route handler, RSC prefetch, server actions                                                   | `@rpc-effect/next`                                                       |
| TanStack Start server route, isomorphic client, loader helpers                                                   | `@rpc-effect/start`                                                      |
| Electron main-process server, preload bridge, renderer link                                                      | `@rpc-effect/electron` (`/main`, `/preload`, `/renderer`)                |
| Schema inference from handler types (no `.output` / `.error`)                                                    | `@rpc-effect/codegen` (CLI `effect-trpc-codegen`, `/vite`, `/loader`, …) |
| Real-server & caller test harnesses                                                                              | `@rpc-effect/test-utils`                                                 |

When wiring Next.js, TanStack Start, Electron, `@rpc-effect/codegen`, or `@rpc-effect/test-utils`, read [`references/frameworks-and-codegen.md`](references/frameworks-and-codegen.md).

## Effect v4 idioms (use these, never Effect v3 or tRPC APIs)

| Concept                            | Use in `@rpc-effect/*` + Effect v4                                                                        |
| ---------------------------------- | --------------------------------------------------------------------------------------------------------- |
| RPC / HTTP modules                 | `effect/rpc`, `effect/http`, `@effect/platform-node`                                                      |
| Service definition                 | `class Svc extends Context.Service<Svc, Shape>()('Svc') {}`, read with `yield* Svc`                       |
| Domain data                        | `class Post extends Schema.Class<Post>('Post')({ id: Schema.Finite, title: Schema.String }) {}`           |
| Domain errors                      | `class PostNotFound extends Schema.TaggedError<PostNotFound>()('PostNotFound', { id: Schema.Finite }) {}` |
| Numbers in schemas                 | Prefer `Schema.Finite` for domain numbers (`Schema.Number` allows `NaN`/`Infinity`)                       |
| Procedure metadata                 | `.annotate(Key, value)` with `Context.Reference`; read via `Context.get(rpc.annotations, Key)`            |
| Request/response headers & cookies | `HttpContext.request`, `HttpContext.setHeader`, `HttpContext.appendHeader`, `HttpContext.setCookie`       |
| Error narrowing                    | Narrow on `error._tag` (survives serialization; check `isClientInfrastructureError(error)`)               |

## Golden path

### 1. Define a shared router (`@rpc-effect/core`)

Keep router modules free of server-only imports because the router value (schemas) ships to clients (unless using `@rpc-effect/codegen`'s `router.client.gen.ts`).

```ts
import { Schema } from 'effect';
import { mutation, query, Router, subscription } from '@rpc-effect/core';

export class Post extends Schema.Class<Post>('Post')({
  id: Schema.Finite,
  title: Schema.String,
  createdAt: Schema.Date,
}) {}

export class PostNotFound extends Schema.TaggedError<PostNotFound>()('PostNotFound', {
  id: Schema.Finite,
}) {}

export const appRouter = Router.make({
  post: {
    byId: query({ payload: { id: Schema.Finite }, success: Post, error: PostNotFound }),
    create: mutation({ payload: { title: Schema.String }, success: Post }),
    onCreated: subscription({ success: Post }),
  },
});

export type AppRouter = typeof appRouter;
```

### 2. Implement handlers and serve (`@rpc-effect/server`)

```ts
import { Effect, Stream } from 'effect';
import { Handlers, toWebHandler } from '@rpc-effect/server';
import { appRouter, Post, PostNotFound } from './router';

export const HandlersLive = Handlers.make(appRouter, {
  post: {
    byId: ({ id }) =>
      id === 1
        ? Effect.succeed(new Post({ id, title: 'Hello', createdAt: new Date() }))
        : Effect.fail(new PostNotFound({ id })),
    create: ({ title }) => Effect.succeed(new Post({ id: 2, title, createdAt: new Date() })),
    onCreated: () => Stream.empty,
  },
});

export const { handler, dispose } = await toWebHandler(appRouter, {
  handlers: HandlersLive,
  path: '/rpc',
});
```

Use `Handlers.withContext(handlers, contextEffect)` to provide per-request services (reading `HttpContext.request` inside the effect). Use `serve` / `runServer` from `@rpc-effect/server/node` for a standalone Node server.

### 3. Call from TypeScript (`@rpc-effect/client`)

```ts
import { Effect } from 'effect';
import {
  createClient,
  httpBatchLink,
  isClientInfrastructureError,
  splitLink,
  wsLink,
  type Client,
} from '@rpc-effect/client';
import { appRouter } from './router';

const client = createClient(appRouter, {
  link: splitLink({
    condition: (op) => op.kind === 'subscription',
    true: wsLink({ url: 'wss://api.example.com/ws', retryTransientErrors: true }),
    false: httpBatchLink({ url: 'https://api.example.com/rpc' }),
  }),
});

// Promise API: rejects with ClientError<PostNotFound>
try {
  const post = await client.post.byId({ id: 1 });
} catch (cause) {
  const err = cause as Client.Error<typeof appRouter.record.post.byId>;
  if (!isClientInfrastructureError(err) && err._tag === 'PostNotFound') {
    console.error(`Missing post ${err.id}`);
  }
}

// Effect API: Effect<Post, PostNotFound | RpcTransportError>
const title = client.$effect.post.byId({ id: 1 }).pipe(
  Effect.map((p) => p.title),
  Effect.catchTag('PostNotFound', () => Effect.succeed('Untitled')),
);
```

### 4. React with TanStack Query (`@rpc-effect/tanstack-react-query`)

```tsx
import { useMutation, useQuery } from '@tanstack/react-query';
import { createRpcContext } from '@rpc-effect/tanstack-react-query';
import type { AppRouter } from './router';

export const { RpcProvider, useRpc, useRpcClient } = createRpcContext<AppRouter>();

function PostView({ id }: { id: number }) {
  const rpc = useRpc();
  const query = useQuery(rpc.post.byId.queryOptions({ id }));
  const create = useMutation(rpc.post.create.mutationOptions());
  if (query.error?._tag === 'PostNotFound') return <p>Not found: {query.error.id}</p>;
  return <p>{query.data?.title}</p>;
}
```

## Non-negotiable invariants & gotchas

- **Client error union:** Promise calls and TanStack Query `error` are `ClientError<E> = E | RpcDefect | RpcTransportError | RpcInterrupted`. Effect client (`client.$effect`) fails with `E | RpcTransportError` (defects stay defects, cancellation is interruption).
- **Absolute URLs:** `httpLink`, `httpBatchLink`, and `wsLink` require absolute URLs (`new URL('/rpc', location.origin).href` in browsers).
- **Matching wire format:** Default serialization is `"ndjson"` on both server and client. Keep `"ndjson"` for HTTP subscriptions and streaming batches; mismatched serialization fails or hangs.
- **Raw `RpcServer.layerHttp`:** Always pass `protocol: "http"` (or `"websocket"`) and `disableFatalDefects: true`.
- **JSON boundaries:** Use `createHydrationHelpers` / `dehydrate` / `hydrate` from `@rpc-effect/tanstack-react-query` (or `Codecs` from `@rpc-effect/core`) across SSR, server actions, and caches so `Schema.Class` and `Schema.TaggedError` instances keep their prototypes and `Date` fields.
- **Batching caveats:** `httpBatchLink` batches queries only (mutations and subscriptions get one POST each). Set auth cookies from a mutation, not a batched query.
- **HTTP status codes:** Handlers cannot set custom HTTP status codes; model expected failures with `Schema.TaggedError`.
- **Reserved router keys:** Top-level router keys cannot be `$effect`, `$router`, `dispose`, or `withHeaders`.
- **Cleanup:** Call `await client.dispose()` (or `await using`) in scripts and tests to release sockets and handler layers.
