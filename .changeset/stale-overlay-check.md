---
'@rpc-effect/core': minor
'@rpc-effect/codegen': minor
---

A `router.gen.ts` written before its handler changed now fails to compile when the handler returns something its `output` schema rejects, or fails with a literal `_tag` that its `error` schema, its middleware and its new `defects` list do not cover. Regenerate committed `router.gen.ts` files, since every entry now carries `defects`.
