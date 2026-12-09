# @rpc-effect/codegen

## 0.1.0

### Minor Changes

- [#69](https://github.com/rpc-effect/rpc-effect/pull/69) [`596a7ac`](https://github.com/rpc-effect/rpc-effect/commit/596a7ac303a848841c7c7f07041c7b20f8a482d7) Thanks [@rajzik](https://github.com/rajzik)! - Initial `0.1.0` release of the `@rpc-effect/*` packages.

### Patch Changes

- [#80](https://github.com/rpc-effect/rpc-effect/pull/80) [`0a93de2`](https://github.com/rpc-effect/rpc-effect/commit/0a93de2a6f848f4ce0e0aa84e23554b106239b12) Thanks [@rajzik](https://github.com/rajzik)! - Under `exactOptionalPropertyTypes`, generate distinct schemas for `x?: T`, `x?: T | undefined` and `x?: undefined`.

- [#81](https://github.com/rpc-effect/rpc-effect/pull/81) [`e6fcbbe`](https://github.com/rpc-effect/rpc-effect/commit/e6fcbbe535223803b28171a8f8e5cc4004430b77) Thanks [@rajzik](https://github.com/rajzik)! - Resolve references to ancestor types in mutually recursive schemas while generating, instead of leaving placeholders.

- [#82](https://github.com/rpc-effect/rpc-effect/pull/82) [`336bb4d`](https://github.com/rpc-effect/rpc-effect/commit/336bb4d5ae8824d926b3365f5112621da1f34e44) Thanks [@rajzik](https://github.com/rajzik)! - Handle recursive collection aliases (`type Tree = ReadonlyArray<Tree>`, tuples, `ReadonlyMap` / `ReadonlySet`, recursive unions) without overflowing the stack; mutable tuples generate `Schema.mutable(Schema.Tuple(...))`, and a recursive type containing a mutable `Map` / `Set` is reported.

- [#78](https://github.com/rpc-effect/rpc-effect/pull/78) [`2bb7218`](https://github.com/rpc-effect/rpc-effect/commit/2bb721826ca2d6ace7df1cd55034663c3f4b5432) Thanks [@rajzik](https://github.com/rajzik)! - Resolve shorthand properties (`{ id }`) in copied schema expressions: the client contract copies or imports their value and keeps the property key when the binding is renamed.

- [#88](https://github.com/rpc-effect/rpc-effect/pull/88) [`0d5421f`](https://github.com/rpc-effect/rpc-effect/commit/0d5421f8b5b9f646338614c7063ef98d94bc5719) Thanks [@rajzik](https://github.com/rajzik)! - Require `effect` (and its `@effect/*` packages) `^4.2.1`; `@rpc-effect/codegen` now requires `unplugin` `^3.7.0`.
