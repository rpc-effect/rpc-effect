---
'@rpc-effect/core': minor
'@rpc-effect/server': minor
---

Serving a `Procedure` router whose inferred outputs have no schema yet is now a compile error at `Handlers.make`, `flat`, `fromService` and `fromProcedures`, naming each path (`procedure 'byId' has no output schema …`). Serve the `router.gen.ts` router that `effect-trpc-codegen` writes, or add `.output(schema)`.
