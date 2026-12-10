---
'@rpc-effect/next': patch
---

`createRscHelpers` accepts the `HydrationBoundary` returned by `createNextRpcClient` with React 18's `@types/react`, where its `propTypes` made it incompatible with the `HydrationBoundary` option.
