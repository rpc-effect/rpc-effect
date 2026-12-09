# @rpc-effect/next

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
