---
'@rpc-effect/server': minor
---

A `Handlers.make` or `Handlers.flat` handler whose services are inferred as `any` (an inline data-first `Effect.catchTag`) now makes the layer require `Handlers.ServicesLostToAny<'<path>'>` instead of `any`, so the compile error names the handler; pipe the effect instead.
