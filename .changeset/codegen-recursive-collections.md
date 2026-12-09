---
'@rpc-effect/codegen': patch
---

Handle recursive collection aliases (`type Tree = ReadonlyArray<Tree>`, tuples, `ReadonlyMap` / `ReadonlySet`, recursive unions) without overflowing the stack; mutable tuples generate `Schema.mutable(Schema.Tuple(...))`, and a recursive type containing a mutable `Map` / `Set` is reported.
