---
'@rpc-effect/next': patch
---

`createNextRpcClient` and `createRscHelpers` require the `middleware` option when the router uses `requiredForClient` middleware, as `createClient` does. `NextRpcClientOptions` now takes the router as its first type parameter (`NextRpcClientOptions<R, P>`).
