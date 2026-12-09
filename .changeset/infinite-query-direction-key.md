---
'@rpc-effect/tanstack-react-query': patch
---

Keep a `direction` field of the procedure input in infinite-query keys (only `cursor` is left out), so inputs that differ by `direction` no longer share a cache entry.
