---
'@rpc-effect/core': minor
'@rpc-effect/server': minor
'@rpc-effect/client': minor
'@rpc-effect/tanstack-react-query': minor
'@rpc-effect/next': minor
'@rpc-effect/start': minor
'@rpc-effect/electron': minor
'@rpc-effect/test-utils': minor
'@rpc-effect/codegen': minor
---

`effect` is now a peer dependency (`^4.2.1`) of every package except `@rpc-effect/codegen`, so your app installs it once and all packages share one Effect instance; add `effect` to your dependencies if you relied on it arriving transitively. `@rpc-effect/test-utils` also peers on `@effect/platform-node` and `@effect/vitest` (`^4.2.1`), the optional `@effect/platform-node` peer of `@rpc-effect/server` rises from `^4.0.1` to `^4.2.1`, `@rpc-effect/codegen` narrows its `typescript` peer to `>=7.0.2 <7.1.0` because it uses the unstable TypeScript 7 API, and every package now ships its MIT `LICENSE` and declares `"license": "MIT"`.
