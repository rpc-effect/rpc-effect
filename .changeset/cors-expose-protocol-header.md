---
'@rpc-effect/core': patch
'@rpc-effect/client': patch
'@rpc-effect/next': patch
---

The docs now tell cross-origin deployments to list `x-rpc-effect-protocol` in `Access-Control-Expose-Headers` as well, without which a version mismatch reaches the browser client as a `400` with no `reason`, and say that a Next.js app on TypeScript 7 needs Next.js 16.2 or newer.
