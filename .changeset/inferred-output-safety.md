---
'@rpc-effect/core': minor
'@rpc-effect/server': minor
'@rpc-effect/codegen': minor
---

Catch inferred-output mistakes at compile time instead of on the first call.

- `@rpc-effect/core`: an inferred builder output is typed `Procedure.InferredOutput<A>` (a marked `Schema.declare<A>`); `Router.UnresolvedOutputs<R>` lists the paths without a runtime schema. `Router.withSchemas` rejects an `output` schema that no longer accepts what the handler returns (a stale `router.gen.ts`), naming the path; it now has one signature for routers and router services. Builder procedures record what an inferring handler fails with (type-only), and an overlay entry with `defects` (the untyped `_tag`s, which the generator always writes) rejects a handler failure with a finite literal `_tag` that neither its `error` schema, its middleware nor `defects` covers. Failures without a `_tag` (a raw `Error`) or with a non-finite one (`string`, `Http${number}`) are not checked: codegen cannot list them, and they reach clients as `RpcDefect`.
- `@rpc-effect/server`: `Handlers.fromService`, `fromProcedures`, `make` and `flat` reject procedures with an unresolved inferred output (`procedure '<path>' has no output schema …`). A `Handlers.make` handler whose services were inferred as `any` (an inline data-first `Effect.catchTag`) now requires `Handlers.ServicesLostToAny<'<path>'>` instead of `any`, so the mistake names the handler; `Handlers.flat` too.
- `@rpc-effect/codegen`: `Procedure`, `Router`, `query` / `mutation` / `subscription` and `Effect` are recognised through import aliases and namespace imports. The command prints a `note:` for failures that reach clients as `RpcDefect`. Generated `router.gen.ts` entries now carry `defects: [...]` (regenerate committed modules).
