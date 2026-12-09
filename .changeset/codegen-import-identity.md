---
'@rpc-effect/codegen': minor
---

The generator now reads `Procedure`, `Router`, `query` and `Effect` through import aliases, namespace imports and barrel re-exports, only when they come from `@rpc-effect/core` or `effect`, and it prints a `note:` for every failure in a handler's error type that is not a schema class (it reaches clients as `RpcDefect`). A same-named factory from your own module is reported instead of being copied into the client module.
