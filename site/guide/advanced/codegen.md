# Schemas from handler types

Routers written with the `Procedure` builder can leave out `.output(...)` and `.error(...)`: the
handler types define the contract. [`@rpc-effect/codegen`](/api/codegen) turns those types into
schemas, so values cross the wire as real `Post` instances and typed errors stay typed.

## Install and run

```sh
pnpm add -D @rpc-effect/codegen   # needs typescript 7.0.x (a peer dependency)

pnpm rpc-effect-codegen src/router.ts            # once
pnpm rpc-effect-codegen --watch src/router.ts    # next to the dev server
pnpm rpc-effect-codegen --check src/router.ts    # in CI: fails when the output is stale
```

`--project <tsconfig.json>` picks the TypeScript project (default `tsconfig.json`).

## Bundler plugins

The generator is an [unplugin](https://unplugin.unjs.io) too. Every entry takes the same options
(`routers`, `project`, `root`), generates when a build starts and on every rebuild in watch mode,
and fails the build on generator errors. In Vite dev errors are warnings, and every change
regenerates.

| Bundler                                                | Import                                               |
| ------------------------------------------------------ | ---------------------------------------------------- |
| Vite (Vitest, TanStack Start, electron-vite, Astro, …) | `@rpc-effect/codegen/vite`                           |
| Rollup, Rolldown                                       | `@rpc-effect/codegen/rollup`, `/rolldown`            |
| webpack (Next.js with `--webpack`), Rspack, Rsbuild    | `@rpc-effect/codegen/webpack`, `/rspack`, `/rsbuild` |
| esbuild, Farm, Bun                                     | `@rpc-effect/codegen/esbuild`, `/farm`, `/bun`       |
| Turbopack (Next.js default)                            | `@rpc-effect/codegen/loader`                         |

```ts
// vite.config.ts
import { rpcEffectCodegen } from '@rpc-effect/codegen/vite';

export default { plugins: [rpcEffectCodegen({ routers: ['src/router.ts'] })] };
```

Turbopack runs webpack loaders, not plugins. Apply the loader to the router module:

```ts
// next.config.ts
import type { NextConfig } from 'next';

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

export default config;
```

The loader runs when Turbopack compiles the router module, which needs the generated modules to
exist already: commit them, or run `rpc-effect-codegen` once before the first build.

Codegen needs TypeScript 7, and a Next.js app on TypeScript 7 needs Next.js 16.2 or newer (see
[supported versions](../versioning#supported-versions)).

## What it writes

For `router.ts`, two modules next to it:

<<< @/snippets/concepts/router-service-inferred.gen.ts#generated [router.gen.ts]

<<< @/snippets/concepts/router-service-inferred.client.gen.ts#client [router.client.gen.ts]

- **`router.gen.ts` is for the server.** It wraps the router module with
  `Router.withSchemas`: the module is imported once, so module-level state (a connection pool or
  an in-memory cache declared at the top of the module) exists once; state created inside `make`
  is created each time the router is built. For a router service it is a router service with the same key that
  runs nothing until it is served: serve it with `Handlers.fromService(AppRouter)` (imported from
  `./router.gen`) plus your middleware layers (`Handlers.fromProcedures` for a `Router.make`
  router).
- **`router.client.gen.ts` is for clients.** Schema-only `query({...})` definitions with the same
  tags, middleware and schemas, and no handlers. It never imports the router module, so handler
  code and server-only imports (database clients, secrets) stay out of client bundles, with any
  bundler or none. A compile-time check in it fails with `router.client.gen.ts is out of date:
  run rpc-effect-codegen` when it no longer matches the server router. Procedure annotations
  ([`.annotate`](../server/middleware#metadata-with-annotate)) are server-side metadata: this module
  omits them and `router.gen.ts` keeps them.

Commit both (and run `--check` in CI), or ignore `*.gen.ts` and generate them before building.

### When a handler changes

The generated modules are a snapshot of the handler types. Three checks catch a stale snapshot:

- `router.gen.ts` stops compiling when a handler no longer returns what its generated `output`
  schema accepts (`the output schema of 'byId' does not accept what its handler returns`), or
  starts failing with an error whose literal `_tag` its `error` schema does not type and its `defects` list
  does not name (`the error schema of 'create' does not cover what its handler fails with
  (Forbidden)`). `defects` is the list of `_tag`s the generator left as `RpcDefect` on purpose.
- `router.client.gen.ts` stops compiling when it no longer matches the server router.
- `rpc-effect-codegen --check` exits 1 when either module differs from a fresh run.

The type checks cover what changes the wire contract. `--check` also catches changes that only
show in the generated files (an error the handler no longer throws, output from a newer generator):
run it in CI. A new failure that is not a schema class and has a non-literal `_tag` (`string`,
`Http${number}`) changes neither: it reaches clients as `RpcDefect`, and when the procedure's
errors are inferred (no `.error(...)`) the command prints a `note:` for it. A schema class joins the generated `error` schema, so `--check` sees it.

For a procedure whose errors are inferred (no `.error(...)`), the command also prints a `note:` for
every failure that is not a schema class (`'create' can
fail with DbError, not a Schema error: clients receive it as RpcDefect`), so a downgraded error is
visible without reading the generator's report.

## What maps to what

| Handler type                                  | Schema                                                               |
| --------------------------------------------- | -------------------------------------------------------------------- |
| `string`, `number`, `boolean`, `bigint`       | `Schema.String`, `Schema.Number`, `Schema.Boolean`, `Schema.BigInt`  |
| literals, `null`, `undefined`, unions         | `Schema.Literal`, `NullOr`, `UndefinedOr`, `Union`                   |
| `void`                                        | none (`Schema.Void`)                                                 |
| `Date`                                        | `Schema.Date`                                                        |
| `T[]`, `ReadonlyArray<T>`, tuples             | `Schema.mutable(Schema.Array(T))`, `Schema.Array(T)`, `Schema.Tuple` |
| tuples with `B?` / `...B[]` elements          | `Schema.optional(B)` elements, `Schema.TupleWithRest`                |
| `Map`, `Set`                                  | `Schema.ReadonlyMap`, `Schema.ReadonlySet`                           |
| `Record<string, T>`                           | `Schema.Record(Schema.String, T)`                                    |
| object types and interfaces                   | `Schema.Struct`                                                      |
| recursive named types                         | a `Schema.suspend` declaration                                       |
| `Schema.Class` / `Schema.TaggedError` classes | imported from their module, or their package (monorepo, dependency)  |

Failures that are Schema classes become the error schema. Anything else (a `Data.TaggedError`, a
raw `Error`) reaches the client as `RpcDefect`, and the generated client types leave it out.
Errors that a procedure's middleware declares are not repeated.

::: warning Gotchas

- Keep schemas, errors and middleware tags in a module the client can import, not in the router
  module: the client module would have to import the router module to reach them, and the
  generator stops with `move it to a module the client can import`.
- Schema classes from another package (a workspace package or a dependency) are imported by
  package name, through its `exports` and barrels, even when the router never imports them. A
  class its package does not export is reported: export it, or import it in the router module.
- A plain class, a function, `any` or a type parameter has no schema. The generator reports the
  procedure's location: add `.output(schema)` there.
- The router is read statically: an exported router service class (`make: Effect.succeed({...})`
  or `Effect.gen(function* () { …; return {...} })`) or `Router.make({...})` constant, with nested
  records, routers and router services. Records built with spreads or function calls, and a
  generator that returns a variable instead of `{...}`, are reported. An exported service whose
  `make` yields no procedures (an ordinary service next to the routers) is skipped.
- A `make` that reads services (`const cfg = yield* AppConfig`) works: the class is served with
  `Handlers.fromService`, and every client or adapter that needs the router synchronously takes
  `router.client.gen.ts` as its contract (a router service that reads services cannot be passed to
  `createClient`, `toWebHandler` and the like). A schema that uses a value declared in `make` is
  reported (`<name> is declared in make`): declare the schema at module level.
- Serving `router.ts` instead of `router.gen.ts` is a compile error: `Handlers.fromService` and
  `Handlers.fromProcedures` report `procedure 'byId' has no output schema …` for every inferred
  procedure that returns a value. Forced with a cast, such a procedure dies with a defect naming
  the fix.
- `Procedure`, `Router`, `query` and `Effect` are recognised by what they refer to, so
  `import { Procedure as Proc }` and `import * as Core from '@rpc-effect/core'` both work. A
  local copy (`const P = Procedure`) does not, and a same-named factory of your own module
  (`helpers.query()`) is reported instead of being copied into the client module.

:::
