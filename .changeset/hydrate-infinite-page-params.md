---
'@rpc-effect/tanstack-react-query': patch
---

Encode infinite-query `pageParams` with the procedure cursor schema when dehydrating and decode them when hydrating, so non-JSON cursors (dates, `Option`, ...) survive the server-to-client handoff.
