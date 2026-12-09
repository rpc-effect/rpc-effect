# @rpc-effect/client

## 0.1.0

### Minor Changes

- [#69](https://github.com/rpc-effect/rpc-effect/pull/69) [`596a7ac`](https://github.com/rpc-effect/rpc-effect/commit/596a7ac303a848841c7c7f07041c7b20f8a482d7) Thanks [@rajzik](https://github.com/rajzik)! - Initial `0.1.0` release of the `@rpc-effect/*` packages.

- [#87](https://github.com/rpc-effect/rpc-effect/pull/87) [`fd2c57e`](https://github.com/rpc-effect/rpc-effect/commit/fd2c57e8183972a705b5b93aaeaa69b3299ad588) Thanks [@rajzik](https://github.com/rajzik)! - Add `splitLink` to route calls between two links by procedure kind, path, annotations, input, or resolved rpc headers, with lazy per-branch initialization and disposal.

### Patch Changes

- [#71](https://github.com/rpc-effect/rpc-effect/pull/71) [`42b2b65`](https://github.com/rpc-effect/rpc-effect/commit/42b2b65c8506e42b0b9bad0a9daae9ecc25edc03) Thanks [@rajzik](https://github.com/rajzik)! - Include failures of client-side middleware in `inferClientError` / `inferEffectClientError` and in the TanStack Query error types of each procedure.

- [#88](https://github.com/rpc-effect/rpc-effect/pull/88) [`0d5421f`](https://github.com/rpc-effect/rpc-effect/commit/0d5421f8b5b9f646338614c7063ef98d94bc5719) Thanks [@rajzik](https://github.com/rajzik)! - Require `effect` (and its `@effect/*` packages) `^4.2.1`; `@rpc-effect/codegen` now requires `unplugin` `^3.7.0`.
- Updated dependencies [[`596a7ac`](https://github.com/rpc-effect/rpc-effect/commit/596a7ac303a848841c7c7f07041c7b20f8a482d7), [`0d5421f`](https://github.com/rpc-effect/rpc-effect/commit/0d5421f8b5b9f646338614c7063ef98d94bc5719)]:
  - @rpc-effect/core@0.1.0
