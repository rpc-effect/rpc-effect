---
'@rpc-effect/codegen': minor
---

The generator now reads `Procedure`, `Router`, `query` and `Effect` through import aliases, namespace imports and barrel re-exports, only when they come from `@rpc-effect/core` or `effect`, and for a procedure whose errors are inferred (no `.error(...)`) it prints a `note:` for every failure that is not a schema class, which reaches clients as `RpcDefect`. A same-named factory from your own module is reported instead of being copied into the client module, and `query` / `mutation` / `subscription` calls are written there through `@rpc-effect/core` rather than through the import the router used.
