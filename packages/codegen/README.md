# @rpc-effect/codegen

Write routers without `.output(...)` / `.error(...)` and let the handler types define the
contract. The generator reads each handler's inferred `Effect<A, E>` / `Stream<A, E>` with the
TypeScript 7 checker and writes the schemas next to the router module:

| Module                 | Contents                                                                                                                                                                    | Import it from          |
| ---------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------- |
| `router.gen.ts`        | `Router.withSchemas(AppRouter, { … })`: the router module itself (imported once, never copied) with the inferred schemas                                                    | the server              |
| `router.client.gen.ts` | the same contract as schema-only `query({...})` definitions: no handlers, no import of the router module, plus a compile-time check that it still matches the server router | clients (browser, apps) |

```ts
// router.ts: no `.output` / `.error`
export class AppRouter extends Context.Service<AppRouter>()('AppRouter', {
  make: Effect.succeed({
    byId: Procedure.input({ id: Schema.Finite }).query(
      Effect.fn(function* ({ id }) {
        const post = yield* findPost(id); // Effect<Post, PostNotFound | DbError>
        return post;
      }),
    ),
  }),
}) {}
```

```sh
effect-trpc-codegen src/router.ts            # once
effect-trpc-codegen --watch src/router.ts    # next to `next dev`, or any dev server
effect-trpc-codegen --check src/router.ts    # CI: exit 1 when a generated module is stale
```

```ts
// server.ts
import { AppRouter } from './router.gen.js';
const web = await toWebHandler(AppRouter, { handlers: Handlers.fromService(AppRouter) });

// client.ts (browser bundle: no handler code, no server imports)
import { AppRouter } from './router.client.gen.js';
const client = createClient(AppRouter, { link: httpLink({ url: 'http://localhost:3000/rpc' }) });
const post = await client.byId({ id: 1 }); // Post (a real instance); fails with PostNotFound
```

`DbError` (a `Data.TaggedError`, not a schema) is not part of the contract: it reaches the client
as `RpcDefect`, and the client types say so.

## Bundlers

The generator is also an [unplugin](https://unplugin.unjs.io), with one entry per bundler. It
generates when a build starts (and on every rebuild in watch mode), fails the build on generator
errors, and only warns in Vite dev, where every change regenerates:

| Bundler                                                    | Entry                                                                 |
| ---------------------------------------------------------- | --------------------------------------------------------------------- |
| Vite (Vitest, TanStack Start, electron-vite, Astro, …)     | `@rpc-effect/codegen/vite`                                            |
| Rollup / Rolldown                                          | `@rpc-effect/codegen/rollup`, `/rolldown`                             |
| webpack (also Next.js with `--webpack`) / Rspack / Rsbuild | `@rpc-effect/codegen/webpack`, `/rspack`, `/rsbuild`                  |
| esbuild / Farm / Bun                                       | `@rpc-effect/codegen/esbuild`, `/farm`, `/bun`                        |
| Turbopack (Next.js default)                                | `@rpc-effect/codegen/loader` (a webpack loader)                       |
| any other unplugin target                                  | `@rpc-effect/codegen/unplugin` (`unplugin`, `codegenUnpluginFactory`) |

```ts
// vite.config.ts (every entry takes the same options)
import { effectTrpcCodegen } from '@rpc-effect/codegen/vite';

export default { plugins: [effectTrpcCodegen({ routers: ['src/router.ts'] })] };
```

Turbopack runs webpack loaders but not plugins: apply the loader to the router module.

```ts
// next.config.ts
const config: NextConfig = {
  turbopack: {
    rules: {
      '**/server/router.ts': {
        loaders: [
          { loader: '@rpc-effect/codegen/loader', options: { routers: ['src/server/router.ts'] } },
        ],
      },
    },
  },
};
```

The loader runs when the router module is compiled (the server imports `router.gen.ts`, which
imports it), so commit the generated modules or run `effect-trpc-codegen` once before the first
build.

## What maps to what

| Handler type                                  | Generated schema                                                    |
| --------------------------------------------- | ------------------------------------------------------------------- |
| `string`, `number`, `boolean`, `bigint`       | `Schema.String`, `Schema.Number`, `Schema.Boolean`, `Schema.BigInt` |
| literals, `null`, `undefined`, unions         | `Schema.Literal`, `NullOr`, `UndefinedOr`, `Union`                  |
| `void` (and `never`)                          | none (the default `Schema.Void`)                                    |
| `Date`                                        | `Schema.Date`                                                       |
| `T[]` / `ReadonlyArray<T>`                    | `Schema.mutable(Schema.Array(T))` / `Schema.Array(T)`               |
| `[A, B]` / `readonly [A, B]`                  | `Schema.mutable(Schema.Tuple(...))` / `Schema.Tuple(...)`           |
| tuples with `B?` / `...B[]` elements          | `Schema.optional(B)` elements, `Schema.TupleWithRest`               |
| `Map<K, V>` / `Set<T>` (and readonly)         | `Schema.ReadonlyMap`, `Schema.ReadonlySet`                          |
| `Record<string, T>` (index signature)         | `Schema.Record(Schema.String, T)`                                   |
| plain object types, interfaces                | `Schema.Struct` (optional properties: see below the table)          |
| recursive named types (`interface Tree`)      | a hoisted `Schema.suspend` declaration                              |
| `Schema.Class` / `Schema.TaggedError` classes | imported from their module (`instanceof` works on the client)       |
| failure members that are Schema classes       | the error schema; other failures are defects                        |

Optional properties follow the checker's view of `undefined`. Under `exactOptionalPropertyTypes`,
`x?: T` becomes `Schema.optionalKey(T)` (the key may be missing; a present `undefined` is
rejected), `x?: T | undefined` becomes `Schema.optional(T)`, and `x?: undefined` becomes
`Schema.optionalKey(Schema.Undefined)`. Without that flag, `x?: T` already allows `undefined` and
becomes `Schema.optional(T)`.

A plain class, a function, `any` / `unknown` or an unresolved type parameter has no schema: the
generator reports it with its location and writes nothing for that module. Add `.output(schema)`
to that procedure.

## For AI agents

**Use this package when**

- a router is written with the `Procedure` builder **without** `.output(...)` / `.error(...)` and
  must be served or called (without the generated schemas `Handlers.fromService` /
  `Handlers.fromProcedures` reject it at compile time, naming each procedure with no output
  schema; if forced, a handler value dies with a defect naming the fix and every failure is a
  defect);
- you want handler code and server-only imports out of client bundles: give clients
  `router.client.gen.ts`.

Do not use it for routers whose procedures all have `.output(...)` (nothing to infer), or for
`query({...})` / `Router.make` contracts implemented with `Handlers.make` (already schema-only).

**Entry points**

| Import path                | Exports                                                                                                                                              | Source                              |
| -------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------- |
| `@rpc-effect/codegen`      | `generate`, `createGenerator`, `runCommand`; types `GenerateOptions`, `GenerateResult`, `GeneratedFile`, `ProcedureReport`, `Generator`, `CommandIO` | `src/generate.ts`, `src/command.ts` |
| `@rpc-effect/codegen/vite` | `effectTrpcCodegen`; types `CodegenPlugin`, `CodegenPluginOptions`, `CodegenPluginContext`                                                           | `src/vite.ts`                       |
| bin `effect-trpc-codegen`  | `[--project tsconfig.json] [--watch \| --check] <router.ts>...`                                                                                      | `src/cli.ts`                        |

**Golden path**

1. Write the router (a router service class or a `Router.make` constant, exported) with
   `Procedure` chains and no `.output` / `.error`; keep schemas, errors and middleware tags in a
   separate module (e.g. `models.ts`).
2. `effect-trpc-codegen src/router.ts`, or the bundler plugin of your bundler
   (`@rpc-effect/codegen/<bundler>`; Turbopack: `@rpc-effect/codegen/loader`).
3. Server: `import { AppRouter } from './router.gen.js'`, serve with
   `Handlers.fromService(AppRouter)` (a router service) or `Handlers.fromProcedures(AppRouter)`
   (a `Router.make` router) plus the middleware layers.
4. Clients: `import { AppRouter } from './router.client.gen.js'` for `createClient`,
   `createRpcContext`, framework adapters.
5. CI: `effect-trpc-codegen --check src/router.ts`.

**Invariants**

- A router service whose `make` reads services (`Effect.gen` with `yield* AppConfig`) is supported:
  `router.client.gen.ts` is the contract every sync API takes (`createClient`, `toWebHandler`,
  `serve`, `createCaller`, adapters, the test harness) because those cannot run such a `make`; the
  class (from `router.gen.ts`) is served only with `Handlers.fromService`.
- Only chains without `.output(...)` / `.inferred(...)` are inferred; a user `.error(...)` is kept
  (and stays checked). Explicit chains and `query({...})` entries are copied to the client module
  as written.
- The server module imports the router module once (`Router.withSchemas`): no duplicated module
  state. For a router service it exports a router service with the same key whose `make` runs only
  when it is built: serve it with `Handlers.fromService`. For a `Router.make` router it exports a
  router: serve it with `Handlers.fromProcedures`.
- The client module imports only what its copied schema expressions reference (resolved through
  the router module's imports; top-level `const` schemas of the router module are copied).
  Same-named bindings from different modules (two local `Input` schemas) stay distinct: the
  later one is renamed `Input_2` in the client module.
- `__contract_<Router>` in the client module is a compile error (`router.client.gen.ts is out of
  date: run effect-trpc-codegen`) when the client contract no longer matches the server router.
- `router.gen.ts` itself is a compile error when a handler no longer returns what its generated
  `output` schema accepts (`the output schema of '<path>' does not accept what its handler
  returns`): `Router.withSchemas` checks each inferred output against the handler's type. Each
  entry also lists the `_tag`s it left untyped (`defects: ["DbError"]`, `defects: []` for none),
  so a handler that starts failing with a literal `_tag` that is not in `error`, its middleware's
  errors or `defects` is a compile error too (`the error schema of '<path>' does not cover what
  its handler fails with (Forbidden)`). Failures that are not schema classes and have no literal tag (a raw `Error`, `_tag: string`,
  `Http${number}`) are not checked: they are defects, and when errors are inferred (no `.error(...)`) the command
  prints a `note:` for them.
- `Procedure`, `Router`, `query` / `mutation` / `subscription` and `Effect` are recognised by
  symbol: aliased imports (`import { Procedure as Proc }`) and namespace imports
  (`Core.Procedure`) work. Only what `@rpc-effect/core` / `effect` declare counts: a same-named
  export of your own module (`helpers.query()`) is reported, not copied to the client.
- For a procedure whose errors are inferred (no `.error(...)`), the command prints a `note:` for
  every failure type that is not a schema class (`'post.create'
  can fail with DbError, not a Schema error: clients receive it as RpcDefect`); the API returns
  them as `ProcedureReport.defects`.
- Errors declared by a procedure's middleware (or a nested router's `.middleware(...)`) are not
  repeated in the inferred error.
- A trailing `.annotate(key, value)` (or `.middleware(...)`) after a procedure, and `.annotate`
  as a builder step, are accepted. The server module keeps annotations (it wraps the router
  module); the client module copies middleware but omits annotations, which are server-side
  metadata for middleware.
- Schema classes from other packages are imported by package name (the router's own import,
  else the checker's package path: workspace symlinks, `exports` subpaths, barrels, `paths`),
  never by a relative path into another package or `node_modules`.
- Optional properties keep exact semantics: under `exactOptionalPropertyTypes`, `x?: T` is
  `Schema.optionalKey` (no present `undefined`) and only `x?: T | undefined` is `Schema.optional`.
- Output is deterministic: a second run with no source change reports every file unchanged.

**Common mistakes**

- Declaring a schema class or middleware tag **in the router module**: fine for the server, an
  error for the client module (`move it to a module the client can import`).
- Serving `router.ts` instead of `router.gen.ts`: inferred procedures have no output schema there
  (`Handlers.fromService` / `fromProcedures` report `procedure '<path>' has no output schema`).
- Relying on types alone for freshness: they catch changed outputs and failures with literal tags, not a
  stale file that still type-checks (an error that is no longer thrown, generator upgrades). Run
  `effect-trpc-codegen --check` in CI.
- Passing a router service whose `make` reads services to `createClient` / `toWebHandler` /
  `createCaller` (compile error; a runtime error naming the fix if cast away): pass
  `router.client.gen.ts` there and serve the class from `router.gen.ts` with `Handlers.fromService`.
- Using a value declared in `make` (`const cfg = yield* AppConfig`, or a local schema) inside a
  schema: reported as `<name> is declared in make`; declare the schema at module level.
- A recursive type that is not an exported interface / type alias, or an anonymous object type
  argument of a generic one (`Tree<{ id: number }>`): the hoisted declaration needs its name
  (`declare it as an exported interface or type`).
- A mutable `Map` / `Set` inside a recursive type (`type M = Map<string, M>`): Effect has no
  schema that decodes to a mutable `Map` / `Set`, so the hoisted `Codec<M>` cannot type-check.
  Reported as `contains a Map, which decodes as ReadonlyMap`; use `ReadonlyMap` / `ReadonlySet`.
- Building router records dynamically (spreads, function calls, a local `const P = Procedure`):
  the generator reads the router statically and reports `cannot read this router entry
  statically`. Import aliases are fine.
- A schema class its package does not export from any import path (an internal module of a
  dependency): reported as `is not exported by its package`; export it or import it in the router.
- Registering the unplugin with Turbopack: Turbopack ignores plugins; use the `/loader` in
  `turbopack.rules` instead.

**Verify**

```sh
pnpm exec vp -C packages/codegen test   # generator, CLI, plugin, runtime round trip, types
node scripts/verify-jsdoc.mjs codegen   # after `pnpm exec vp -C packages/codegen pack`
```

## Schemas from other packages

Schema classes can live in a workspace package or a published dependency, and the router does not
have to import them (a handler can return what a function from another package returns). The
generated modules import each class the way TypeScript's declaration emit would from the router
module:

- the router's own import of it, when there is one (copied as written);
- otherwise its package import path, as the checker resolves it: a pnpm / npm / yarn workspace
  symlink back to the package name, an `exports` subpath (`@acme/models/errors`), a barrel
  re-export, tsconfig `paths`, or a published package's `.d.ts`;
- otherwise (the same package) a relative import of the declaring module.

A class its package does not export from any import path is reported
(`… is not exported by its package`): export it, or import it in the router module.

## Limits

- Routers are read statically: an exported router service class whose `make` is
  `Effect.succeed({...})` / `Effect.sync(() => ({...}))` / `Effect.gen(function* () { …; return {...} })`,
  or `Router.make({...})` (with `.middleware(...)`), with nested records, routers and router
  services. For `Effect.gen` the object of the generator's last top-level `return` is read; a
  router `make` that returns anything else (`return routes`) is reported as `make must return an
  object literal`. An exported service whose `make` yields no procedure, router or router service
  (an ordinary service next to the routers) is skipped.
- A schema expression (`.input` / `.output` / `.error` / middleware) that uses a value declared
  inside the `Effect.gen` generator (`const cfg = yield* AppConfig`) stops the generator with
  `<name> is declared in make: …` and its location: the client cannot have that value.
- Annotations (`.annotate(key, value)`) are not part of the client contract: the client module
  omits them, so a middleware that runs in the client (`requiredForClient`) does not see them in
  `rpc.annotations`. Read annotations in server middleware.
- No code transform: the plugins only write the generated modules. The client stays
  handler-free because it imports the generated client module, which works with every bundler
  and without one.
- Requires TypeScript 7.0.x (`typescript/unstable/sync`): a peer dependency pinned to `>=7.0.2 <7.1.0`,
  because the unstable API can change in a minor release.
