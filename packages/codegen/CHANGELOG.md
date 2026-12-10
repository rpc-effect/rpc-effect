# @rpc-effect/codegen

## 1.0.0

### Major Changes

- [#98](https://github.com/rpc-effect/rpc-effect/pull/98) [`c081595`](https://github.com/rpc-effect/rpc-effect/commit/c0815951c8fd83b1aaeb8bff94390c935f7de87d) Thanks [@rajzik](https://github.com/rajzik)! - First stable release: the public API now follows semver, so breaking changes wait for the next major. Every package now declares Node.js 22.19 or later in `engines` (was 22.18), the minimum of `@effect/platform-node` 4.2, so `npm install --engine-strict` on the declared floor succeeds.

### Minor Changes

- [#92](https://github.com/rpc-effect/rpc-effect/pull/92) [`c83886a`](https://github.com/rpc-effect/rpc-effect/commit/c83886a2418430a2cc3caaee574638948d563882) Thanks [@rajzik](https://github.com/rajzik)! - The generator now reads `Procedure`, `Router`, `query` and `Effect` through import aliases, namespace imports and barrel re-exports, only when they come from `@rpc-effect/core` or `effect`, and for a procedure whose errors are inferred (no `.error(...)`) it prints a `note:` for every failure that is not a schema class, which reaches clients as `RpcDefect`. A same-named factory from your own module is reported instead of being copied into the client module, and `query` / `mutation` / `subscription` calls are written there through `@rpc-effect/core` rather than through the import the router used.

- [#97](https://github.com/rpc-effect/rpc-effect/pull/97) [`a3ff9a4`](https://github.com/rpc-effect/rpc-effect/commit/a3ff9a445437fcf9fa041436e7e9efd0bf753c6d) Thanks [@rajzik](https://github.com/rajzik)! - `effect` is now a peer dependency (`^4.2.1`) of every package except `@rpc-effect/codegen`, so your app installs it once and all packages share one Effect instance; add `effect` to your dependencies if you relied on it arriving transitively. `@rpc-effect/test-utils` also peers on `@effect/platform-node` and `@effect/vitest` (`^4.2.1`), the optional `@effect/platform-node` peer of `@rpc-effect/server` rises from `^4.0.1` to `^4.2.1`, `@rpc-effect/codegen` narrows its `typescript` peer to `>=7.0.2 <7.1.0` because it uses the unstable TypeScript 7 API, and every package now ships its MIT `LICENSE` and declares `"license": "MIT"`.

- [#97](https://github.com/rpc-effect/rpc-effect/pull/97) [`a3ff9a4`](https://github.com/rpc-effect/rpc-effect/commit/a3ff9a445437fcf9fa041436e7e9efd0bf753c6d) Thanks [@rajzik](https://github.com/rajzik)! - Rename the project from `effect-trpc` to `rpc-effect` everywhere it is visible. The codegen CLI is now `rpc-effect-codegen` (replace `effect-trpc-codegen` in your scripts; there is no alias), the bundler plugins export `rpcEffectCodegen` and the loader `rpcEffectCodegenLoader`, and generated modules name `rpc-effect-codegen` in their header. Electron uses the default channel `"rpc-effect"`, the handshake `"rpc-effect/connect"` and the header `x-rpc-effect-sender-id` (upgrade main, preload and renderer together), the Next.js server-action type marker is `'~rpc-effect/action'`, Schema-encoded dehydrated queries carry a `rpcEffect` marker instead of `effectTrpc` (dehydrate and hydrate with the same version), and error messages, JSDoc and package descriptions say `rpc-effect`.

- [#92](https://github.com/rpc-effect/rpc-effect/pull/92) [`c83886a`](https://github.com/rpc-effect/rpc-effect/commit/c83886a2418430a2cc3caaee574638948d563882) Thanks [@rajzik](https://github.com/rajzik)! - A `router.gen.ts` written before its handler changed now fails to compile when the handler returns something its `output` schema rejects, or fails with a literal `_tag` that its `error` schema, its middleware and its new `defects` list do not cover. The failure check applies to entries that list `defects`, which the generator now writes, so regenerate committed `router.gen.ts` files.

### Patch Changes

- [#97](https://github.com/rpc-effect/rpc-effect/pull/97) [`a3ff9a4`](https://github.com/rpc-effect/rpc-effect/commit/a3ff9a445437fcf9fa041436e7e9efd0bf753c6d) Thanks [@rajzik](https://github.com/rajzik)! - The declarations of `@rpc-effect/codegen/webpack`, `/rspack`, `/rsbuild`, `/rolldown`, `/farm` and `/bun` no longer reference undeclared plugin types (`WebpackPluginInstance`, `BunPlugin`, ...): `rpcEffectCodegen` is typed as unplugin's plugin factory instead of an unresolved name that `skipLibCheck` turned into `any`.

- [#98](https://github.com/rpc-effect/rpc-effect/pull/98) [`c081595`](https://github.com/rpc-effect/rpc-effect/commit/c0815951c8fd83b1aaeb8bff94390c935f7de87d) Thanks [@rajzik](https://github.com/rajzik)! - A Vite config that imports `@rpc-effect/codegen/vite` now type-checks without `skipLibCheck`: the entry's declarations no longer load unplugin's, which import webpack, Rspack, Bun and the other bundlers' types. `rpcEffectCodegen` from `/vite` returns `{ readonly name: string }`, which Vite's `plugins` accepts; code that read Vite hooks off the result (`.enforce`, `.configResolved`) no longer type-checks.

- [#97](https://github.com/rpc-effect/rpc-effect/pull/97) [`a3ff9a4`](https://github.com/rpc-effect/rpc-effect/commit/a3ff9a445437fcf9fa041436e7e9efd0bf753c6d) Thanks [@rajzik](https://github.com/rajzik)! - On Windows, the bundler plugins and the loader now watch only the project's own sources, as native paths. Before, `node_modules` files slipped into the watch list because TypeScript reports `/`-separated file names.

## 0.1.0

### Minor Changes

- [#69](https://github.com/rpc-effect/rpc-effect/pull/69) [`596a7ac`](https://github.com/rpc-effect/rpc-effect/commit/596a7ac303a848841c7c7f07041c7b20f8a482d7) Thanks [@rajzik](https://github.com/rajzik)! - Initial `0.1.0` release of the `@rpc-effect/*` packages.

### Patch Changes

- [#80](https://github.com/rpc-effect/rpc-effect/pull/80) [`0a93de2`](https://github.com/rpc-effect/rpc-effect/commit/0a93de2a6f848f4ce0e0aa84e23554b106239b12) Thanks [@rajzik](https://github.com/rajzik)! - Under `exactOptionalPropertyTypes`, generate distinct schemas for `x?: T`, `x?: T | undefined` and `x?: undefined`.

- [#81](https://github.com/rpc-effect/rpc-effect/pull/81) [`e6fcbbe`](https://github.com/rpc-effect/rpc-effect/commit/e6fcbbe535223803b28171a8f8e5cc4004430b77) Thanks [@rajzik](https://github.com/rajzik)! - Resolve references to ancestor types in mutually recursive schemas while generating, instead of leaving placeholders.

- [#82](https://github.com/rpc-effect/rpc-effect/pull/82) [`336bb4d`](https://github.com/rpc-effect/rpc-effect/commit/336bb4d5ae8824d926b3365f5112621da1f34e44) Thanks [@rajzik](https://github.com/rajzik)! - Handle recursive collection aliases (`type Tree = ReadonlyArray<Tree>`, tuples, `ReadonlyMap` / `ReadonlySet`, recursive unions) without overflowing the stack; mutable tuples generate `Schema.mutable(Schema.Tuple(...))`, and a recursive type containing a mutable `Map` / `Set` is reported.

- [#78](https://github.com/rpc-effect/rpc-effect/pull/78) [`2bb7218`](https://github.com/rpc-effect/rpc-effect/commit/2bb721826ca2d6ace7df1cd55034663c3f4b5432) Thanks [@rajzik](https://github.com/rajzik)! - Resolve shorthand properties (`{ id }`) in copied schema expressions: the client contract copies or imports their value and keeps the property key when the binding is renamed.

- [#88](https://github.com/rpc-effect/rpc-effect/pull/88) [`0d5421f`](https://github.com/rpc-effect/rpc-effect/commit/0d5421f8b5b9f646338614c7063ef98d94bc5719) Thanks [@rajzik](https://github.com/rajzik)! - Require `effect` (and its `@effect/*` packages) `^4.2.1`; `@rpc-effect/codegen` now requires `unplugin` `^3.7.0`.
