# effect-trpc

A tRPC-style, end-to-end type-safe RPC layer for [Effect](https://effect.website) v4, with a
first-class bridge to [TanStack React Query](https://tanstack.com/query) and adapters for Next.js,
TanStack Start and Electron.

- **Typed errors and return types everywhere.** A procedure's success schema and `Schema.TaggedError`
  union flow from the server handler to the Promise/Effect client and into TanStack Query's `TError`.
  Infrastructure failures (defects, transport, interruption) are typed separately — never disguised
  as your domain errors.
- **Automatic (de)serialization with Effect Schema.** `Schema.Class` instances and schema errors
  cross the wire (and SSR hydration) and arrive as real class instances.
- **Built on `effect/rpc`**, not a reimplementation: `RpcGroup`, `RpcServer`, `RpcClient`,
  `RpcMiddleware` and `RpcSerialization` do the heavy lifting.

## Documentation

The reference site lives in [`site/`](site/) and is deployed on Vercel
(<https://rpc-effect.vercel.app>, with a preview per pull request): guides for every package, framework setups,
advanced recipes, an API reference generated from the JSDoc, and LLM-ready bundles
(`/llms.txt`, `/llms-full.txt`, `/llms/<package>.txt`). Run it locally with
`pnpm docs:dev` (after `pnpm exec vp run -r build`).

## For AI agents

Start here, then read the `## For AI agents` section of the package you are touching. Every public
export carries Effect-style JSDoc (summary, **When to use**, **Details**, **Gotchas**, a
type-checked **Example**, `@category`, `@since`): hover it, or read it in `packages/<name>/src`.

**Pick the package by job**

| You need to…                                              | Use                                                        |
| --------------------------------------------------------- | ---------------------------------------------------------- |
| Declare procedures and a router (shared by server+client) | `@rpc-effect/core`                                         |
| Implement handlers and serve them (Node, fetch, caller)   | `@rpc-effect/server` (`/node` for a Node listener)         |
| Call procedures from TS (Promise or Effect)               | `@rpc-effect/client`                                       |
| Use procedures in React with TanStack Query               | `@rpc-effect/tanstack-react-query`                         |
| Wire it into Next.js App Router / RSC / server actions    | `@rpc-effect/next`                                         |
| Wire it into TanStack Start (server route + loaders)      | `@rpc-effect/start`                                        |
| Run the server in Electron main, call it from a renderer  | `@rpc-effect/electron` (`/main`, `/preload`, `/renderer`)  |
| Write tests against a real server                         | `@rpc-effect/test-utils`                                   |
| Generate schemas from handler types (no `.output`)        | `@rpc-effect/codegen` (CLI `effect-trpc-codegen`, `/vite`) |

**Golden path:** `Router.make({...})` in a shared module (core) → `Handlers.make(router, {...})` and
`toWebHandler` / `serve` (server) → `createClient(router, { link: httpLink({ url }) })` (client) →
`createRpcOptionsProxy` + `useQuery(rpc.x.queryOptions(input))` (tanstack-react-query) → the
framework adapter for your app.

**Invariants**

- Effect v4 only (`Context.Service`, `yield* Service`, `effect/rpc`, `effect/http`). Verify APIs in
  `node_modules/effect/dist/**/*.d.ts`; v3 snippets from memory are usually wrong.
- Domain data is `Schema.Class`, typed errors are `Schema.TaggedError`; narrow on `_tag`.
- Client-side errors are `ClientError<E> = E | RpcDefect | RpcTransportError | RpcInterrupted`.
- Cross a JSON boundary (SSR, server actions, caches) only through the provided codecs /
  `dehydrate` / `hydrate`, or class instances are lost.
- Servers built on `RpcServer.layerHttp` use `protocol: "http"` and `disableFatalDefects: true`;
  client URLs are absolute.

**Using `@rpc-effect/*` in an application?** Install the consumer skill in
[`skills/rpc-effect/SKILL.md`](skills/rpc-effect/SKILL.md) (`npx skills add rpc-effect/rpc-effect`)
or point your agent at <https://rpc-effect.vercel.app/llms.txt>.

**Before you hand work back (contributors):** use the repository-local
[verification skill](.agents/skills/verify-effect-trpc/SKILL.md) to select checks and the
[docs-and-api skill](.agents/skills/docs-and-api/SKILL.md) when changing public exports or guides.
New or changed exports follow [`docs/jsdoc-style.md`](docs/jsdoc-style.md).

## Packages

| Package                            | Purpose                                                                                                                                                                                                    |
| ---------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `@rpc-effect/core`                 | Router/procedure definitions (`query`, `mutation`, `subscription`, `Router.make`, `.annotate`), `HttpContext` (request, response headers, cookies), the client error model, JSON codecs                    |
| `@rpc-effect/server`               | Handler layers (`Handlers.withContext`), HTTP / fetch `Request → Response` adapters (`onError`), in-process caller, middleware                                                                             |
| `@rpc-effect/client`               | `createClient` + links (`httpLink`, `httpBatchLink`, `wsLink`, `localLink`, `splitLink`): Promise and Effect clients                                                                                       |
| `@rpc-effect/tanstack-react-query` | Options proxy modeled on `@trpc/tanstack-react-query`: `queryOptions`, `infiniteQueryOptions`, `mutationOptions`, `subscriptionOptions`, keys/filters, provider, `useSubscription`, Schema-aware hydration |
| `@rpc-effect/next`                 | Next.js App Router route handler, RSC prefetch + `HydrateClient`, server-action caller                                                                                                                     |
| `@rpc-effect/start`                | TanStack Start server route handler, isomorphic client, loader helpers                                                                                                                                     |
| `@rpc-effect/electron`             | Main-process server and renderer link over `MessagePort`, preload bridge                                                                                                                                   |
| `@rpc-effect/test-utils`           | Shared test harness (real Node HTTP server + clients)                                                                                                                                                      |
| `@rpc-effect/codegen`              | Schema generator for routers written without `.output` / `.error`: server overlay (`router.gen.ts`), handler-free client contract (`router.client.gen.ts`), CLI and Vite plugin                            |

Install `effect` (`^4.2.1`) yourself: every package except `@rpc-effect/codegen` lists it as a peer
dependency, so the app holds one Effect instance. The packages are ESM-only (no CommonJS `require`
export condition); CommonJS code on Node ≥ 22.18 can still load them with `require()`, which loads
ES modules. All packages share one version and are MIT licensed. See the
[installation guide](https://rpc-effect.vercel.app/guide/installation) for the commands and peers per package.

## Toolchain

This repository uses [Vite+](https://viteplus.dev) (`vp`) as the single toolchain entry point,
TypeScript 7 (`tsgo`) for type-checking, Oxlint (type-aware via tsrs, plus the Effect rules of
[`@effect/tsgo`](https://github.com/Effect-TS/tsgo)) for linting and Oxfmt for formatting. `pnpm check`
runs `effect-tsgo vp check`, which loads the Effect-patched Oxlint binding; plain `vp check` cannot
load the `effecttsgo` plugin. Development and CI use Node 24 from `.nvmrc`; the library supports
Node ≥ 22.18. Use the exact pnpm version in `packageManager` in `package.json`.

On a fresh checkout, activate Node with `nvm use` if using nvm, then run the install and build
below. Cross-package imports resolve through `dist/`, so build before type-aware checks or tests.
No global Vite+ installation is needed.

```bash
pnpm install --frozen-lockfile # install the locked workspace dependencies
pnpm exec vp run -r build    # build workspace packages → dist/ before checks and tests
pnpm check                   # format + lint + type-check; lint warnings fail (--deny-warnings)
pnpm check --fix             # fix formatting and autofixable lint
pnpm exec vp run typecheck   # tsgo --build across all packages (project references)
pnpm exec vp run -r test     # Vitest 5 in every package (runtime + type tests)
pnpm exec vp -C packages/core test   # one package
pnpm docs:check              # JSDoc contract + type-check every @example (after build)
pnpm docs:dev                # the documentation site (site/), with the generated API reference
pnpm docs:build              # build the site; fails on dead links
pnpm ready                   # CI sequence: build, check, typecheck, tests, JSDoc
pnpm changeset               # create a changeset for user-facing package changes
node scripts/verify-package.mjs core # workspace build + repo checks, core tests and JSDoc
```

## Releases

Packages are versioned and published with [Changesets](https://changesets.dev) (`@changesets/cli` v3)
and automated by [`.github/workflows/release.yml`](.github/workflows/release.yml):

1. **In pull requests:** run `pnpm changeset` for any user-facing change to a publishable package in
   `packages/*` and commit the generated `.changeset/*.md` file.
   [`.github/workflows/changeset-status.yml`](.github/workflows/changeset-status.yml) posts a
   non-blocking summary on every PR.
2. **Version PR:** pushing changesets to `main` opens or updates a `Version Packages` PR that bumps
   affected package versions, updates `CHANGELOG.md` files (with GitHub PR/commit links via
   `@changesets/changelog-github`), and formats the result with `vp fmt`.
3. **Publish:** merging the `Version Packages` PR builds all packages, packs tarballs in an isolated
   job (`pnpm pack`, resolving `workspace:*` and `catalog:`), publishes them to npm via
   [Trusted Publishing (OIDC)](https://docs.npmjs.com/trusted-publishers) with Sigstore provenance,
   and creates git tags and GitHub Releases.

Private packages (`@rpc-effect/e2e`, `@rpc-effect/site`, and `@rpc-effect-examples/*`) are ignored
and never published.

**One-time repository setup for maintainers:**

- In GitHub repository settings (`Actions → General → Workflow permissions`), enable **Allow GitHub
  Actions to create and approve pull requests**.
- On npmjs.com, bootstrap each `@rpc-effect/*` package (initial publish with `pnpm release` if not
  yet created on npm) and configure **Trusted Publisher** pointing to `rpc-effect/rpc-effect` and
  workflow `release.yml`.

### Layout

```
vite.config.ts        # root: lint (Oxlint + tsrs), fmt (Oxfmt), cached tasks — the only lint/fmt config
tsconfig.base.json    # shared strict TS options (NodeNext, verbatimModuleSyntax, exactOptionalPropertyTypes)
tsconfig.json         # solution file with project references for tsgo --build
pnpm-workspace.yaml   # workspace globs, dependency catalog, vite/vitest overrides required by Vite+
packages/<name>/
  package.json        # ESM, exports ./dist/index.mjs + ./dist/index.d.mts, build = vp pack, test = vp test
  tsconfig.json       # extends base, project references to sibling packages
  vite.config.ts      # pack entry + vitest config ONLY (lint/fmt live at the root)
  src/index.ts        # public barrel
  test/*.test.ts(x)   # runtime tests (import from 'vite-plus/test' or '@effect/vitest')
  test/*.test-d.ts    # type tests (vitest typecheck)
scripts/verify-*.mjs  # verification oracles (verify-jsdoc.mjs enforces docs/jsdoc-style.md)
docs/                 # JSDoc style guide, tRPC test inventory and parity table
```

### Conventions

- Effect v4 APIs only (`effect`, `effect/rpc`, `effect/http`, `effect/schema`). Check
  `node_modules/effect/dist/**/*.d.ts` before using an API from memory — v3 docs are frequently wrong
  for v4.
- Typed errors are `Schema.TaggedError` classes; discriminate on `_tag` (never `instanceof` across
  serialization boundaries).
- `RpcServer.layerHttp` is always configured with `protocol: "http"` and `disableFatalDefects: true`.
- No new production dependencies without discussion; use the catalog in `pnpm-workspace.yaml`.
