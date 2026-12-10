---
'@rpc-effect/codegen': patch
---

The declarations of `@rpc-effect/codegen/webpack`, `/rspack`, `/rsbuild`, `/rolldown`, `/farm` and `/bun` no longer reference undeclared plugin types (`WebpackPluginInstance`, `BunPlugin`, ...): `effectTrpcCodegen` is typed as unplugin's plugin factory instead of an unresolved name that `skipLibCheck` turned into `any`.
