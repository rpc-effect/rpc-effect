# @rpc-effect/next

## 1.0.0

### Major Changes

- [#98](https://github.com/rpc-effect/rpc-effect/pull/98) [`c081595`](https://github.com/rpc-effect/rpc-effect/commit/c0815951c8fd83b1aaeb8bff94390c935f7de87d) Thanks [@rajzik](https://github.com/rajzik)! - First stable release: the public API now follows semver, so breaking changes wait for the next major. Every package now declares Node.js 22.19 or later in `engines` (was 22.18), the minimum of `@effect/platform-node` 4.2, so `npm install --engine-strict` on the declared floor succeeds.

### Minor Changes

- [#97](https://github.com/rpc-effect/rpc-effect/pull/97) [`a3ff9a4`](https://github.com/rpc-effect/rpc-effect/commit/a3ff9a445437fcf9fa041436e7e9efd0bf753c6d) Thanks [@rajzik](https://github.com/rajzik)! - Add opt-in `maxBodySize` and `maxBatchSize` options to every HTTP adapter (answered `413` before any handler runs) and a wire protocol version check: clients send `x-rpc-effect-protocol` (`PROTOCOL_VERSION`), servers and the Electron main process refuse another version, and `RpcTransportError` now carries `status` and `reason` (`"PayloadTooLarge"` or `"ProtocolVersionMismatch"`). Cross-origin deployments must allow the `x-rpc-effect-protocol` header in `Access-Control-Allow-Headers`.

- [#97](https://github.com/rpc-effect/rpc-effect/pull/97) [`a3ff9a4`](https://github.com/rpc-effect/rpc-effect/commit/a3ff9a445437fcf9fa041436e7e9efd0bf753c6d) Thanks [@rajzik](https://github.com/rajzik)! - `effect` is now a peer dependency (`^4.2.1`) of every package except `@rpc-effect/codegen`, so your app installs it once and all packages share one Effect instance; add `effect` to your dependencies if you relied on it arriving transitively. `@rpc-effect/test-utils` also peers on `@effect/platform-node` and `@effect/vitest` (`^4.2.1`), the optional `@effect/platform-node` peer of `@rpc-effect/server` rises from `^4.0.1` to `^4.2.1`, `@rpc-effect/codegen` narrows its `typescript` peer to `>=7.0.2 <7.1.0` because it uses the unstable TypeScript 7 API, and every package now ships its MIT `LICENSE` and declares `"license": "MIT"`.

- [#97](https://github.com/rpc-effect/rpc-effect/pull/97) [`a3ff9a4`](https://github.com/rpc-effect/rpc-effect/commit/a3ff9a445437fcf9fa041436e7e9efd0bf753c6d) Thanks [@rajzik](https://github.com/rajzik)! - Rename the project from `effect-trpc` to `rpc-effect` everywhere it is visible. The codegen CLI is now `rpc-effect-codegen` (replace `effect-trpc-codegen` in your scripts; there is no alias), the bundler plugins export `rpcEffectCodegen` and the loader `rpcEffectCodegenLoader`, and generated modules name `rpc-effect-codegen` in their header. Electron uses the default channel `"rpc-effect"`, the handshake `"rpc-effect/connect"` and the header `x-rpc-effect-sender-id` (upgrade main, preload and renderer together), the Next.js server-action type marker is `'~rpc-effect/action'`, Schema-encoded dehydrated queries carry a `rpcEffect` marker instead of `effectTrpc` (dehydrate and hydrate with the same version), and error messages, JSDoc and package descriptions say `rpc-effect`.

### Patch Changes

- [#98](https://github.com/rpc-effect/rpc-effect/pull/98) [`c081595`](https://github.com/rpc-effect/rpc-effect/commit/c0815951c8fd83b1aaeb8bff94390c935f7de87d) Thanks [@rajzik](https://github.com/rajzik)! - The docs now tell cross-origin deployments to list `x-rpc-effect-protocol` in `Access-Control-Expose-Headers` as well, without which a version mismatch reaches the browser client as a `400` with no `reason`, and say that a Next.js app on TypeScript 7 needs Next.js 16.2 or newer.

- [#97](https://github.com/rpc-effect/rpc-effect/pull/97) [`a3ff9a4`](https://github.com/rpc-effect/rpc-effect/commit/a3ff9a445437fcf9fa041436e7e9efd0bf753c6d) Thanks [@rajzik](https://github.com/rajzik)! - `createRscHelpers` accepts the `HydrationBoundary` returned by `createNextRpcClient` with React 18's `@types/react`, where its `propTypes` made it incompatible with the `HydrationBoundary` option.
- Updated dependencies [[`c83886a`](https://github.com/rpc-effect/rpc-effect/commit/c83886a2418430a2cc3caaee574638948d563882), [`a3ff9a4`](https://github.com/rpc-effect/rpc-effect/commit/a3ff9a445437fcf9fa041436e7e9efd0bf753c6d), [`c081595`](https://github.com/rpc-effect/rpc-effect/commit/c0815951c8fd83b1aaeb8bff94390c935f7de87d), [`a3ff9a4`](https://github.com/rpc-effect/rpc-effect/commit/a3ff9a445437fcf9fa041436e7e9efd0bf753c6d), [`a3ff9a4`](https://github.com/rpc-effect/rpc-effect/commit/a3ff9a445437fcf9fa041436e7e9efd0bf753c6d), [`c83886a`](https://github.com/rpc-effect/rpc-effect/commit/c83886a2418430a2cc3caaee574638948d563882), [`c081595`](https://github.com/rpc-effect/rpc-effect/commit/c0815951c8fd83b1aaeb8bff94390c935f7de87d), [`a3ff9a4`](https://github.com/rpc-effect/rpc-effect/commit/a3ff9a445437fcf9fa041436e7e9efd0bf753c6d), [`c83886a`](https://github.com/rpc-effect/rpc-effect/commit/c83886a2418430a2cc3caaee574638948d563882), [`c83886a`](https://github.com/rpc-effect/rpc-effect/commit/c83886a2418430a2cc3caaee574638948d563882)]:
  - @rpc-effect/client@1.0.0
  - @rpc-effect/core@1.0.0
  - @rpc-effect/server@1.0.0
  - @rpc-effect/tanstack-react-query@1.0.0

## 0.1.0

### Minor Changes

- [#69](https://github.com/rpc-effect/rpc-effect/pull/69) [`596a7ac`](https://github.com/rpc-effect/rpc-effect/commit/596a7ac303a848841c7c7f07041c7b20f8a482d7) Thanks [@rajzik](https://github.com/rajzik)! - Initial `0.1.0` release of the `@rpc-effect/*` packages.

### Patch Changes

- [#72](https://github.com/rpc-effect/rpc-effect/pull/72) [`ffb3715`](https://github.com/rpc-effect/rpc-effect/commit/ffb371543243e64ad6acd422c4a84df7d2d28718) Thanks [@rajzik](https://github.com/rajzik)! - `createNextRpcClient` and `createRscHelpers` require the `middleware` option when the router uses `requiredForClient` middleware, as `createClient` does. `NextRpcClientOptions` now takes the router as its first type parameter (`NextRpcClientOptions<R, P>`).

- [#88](https://github.com/rpc-effect/rpc-effect/pull/88) [`0d5421f`](https://github.com/rpc-effect/rpc-effect/commit/0d5421f8b5b9f646338614c7063ef98d94bc5719) Thanks [@rajzik](https://github.com/rajzik)! - Require `effect` (and its `@effect/*` packages) `^4.2.1`; `@rpc-effect/codegen` now requires `unplugin` `^3.7.0`.
- Updated dependencies [[`42b2b65`](https://github.com/rpc-effect/rpc-effect/commit/42b2b65c8506e42b0b9bad0a9daae9ecc25edc03), [`2bec12c`](https://github.com/rpc-effect/rpc-effect/commit/2bec12c5e573ba2a6c7ef114b206b303387b8a78), [`0eaaaca`](https://github.com/rpc-effect/rpc-effect/commit/0eaaaca293fa8fcab9bb60daa0b3da34aed6fe91), [`437c4de`](https://github.com/rpc-effect/rpc-effect/commit/437c4de97ee1b94ba415bcde9f00ff6d83c019f8), [`596a7ac`](https://github.com/rpc-effect/rpc-effect/commit/596a7ac303a848841c7c7f07041c7b20f8a482d7), [`1a04489`](https://github.com/rpc-effect/rpc-effect/commit/1a044898bcfa5b9c5998c129383563d7ec3fadc2), [`fd2c57e`](https://github.com/rpc-effect/rpc-effect/commit/fd2c57e8183972a705b5b93aaeaa69b3299ad588), [`0d5421f`](https://github.com/rpc-effect/rpc-effect/commit/0d5421f8b5b9f646338614c7063ef98d94bc5719)]:
  - @rpc-effect/client@0.1.0
  - @rpc-effect/tanstack-react-query@0.1.0
  - @rpc-effect/core@0.1.0
  - @rpc-effect/server@0.1.0
