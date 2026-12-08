---
'@rpc-effect/codegen': patch
---

Resolve shorthand properties (`{ id }`) in copied schema expressions: the client contract copies or imports their value and keeps the property key when the binding is renamed.
