---
'@rpc-effect/codegen': patch
---

A Vite config that imports `@rpc-effect/codegen/vite` now type-checks without `skipLibCheck`: the entry's declarations no longer load unplugin's, which import webpack, Rspack, Bun and the other bundlers' types. `rpcEffectCodegen` from `/vite` returns `{ readonly name: string }`, which Vite's `plugins` accepts; code that read Vite hooks off the result (`.enforce`, `.configResolved`) no longer type-checks.
