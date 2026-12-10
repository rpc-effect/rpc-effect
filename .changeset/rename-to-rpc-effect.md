---
'@rpc-effect/codegen': minor
'@rpc-effect/electron': minor
'@rpc-effect/next': minor
'@rpc-effect/tanstack-react-query': minor
'@rpc-effect/core': patch
'@rpc-effect/client': patch
'@rpc-effect/server': patch
'@rpc-effect/start': patch
'@rpc-effect/test-utils': patch
---

Rename the project from `effect-trpc` to `rpc-effect` everywhere it is visible. The codegen CLI is now `rpc-effect-codegen` (replace `effect-trpc-codegen` in your scripts; there is no alias), the bundler plugins export `rpcEffectCodegen` and the loader `rpcEffectCodegenLoader`, and generated modules name `rpc-effect-codegen` in their header. Electron uses the default channel `"rpc-effect"`, the handshake `"rpc-effect/connect"` and the header `x-rpc-effect-sender-id` (upgrade main, preload and renderer together), the Next.js server-action type marker is `'~rpc-effect/action'`, Schema-encoded dehydrated queries carry a `rpcEffect` marker instead of `effectTrpc` (dehydrate and hydrate with the same version), and error messages, JSDoc and package descriptions say `rpc-effect`.
