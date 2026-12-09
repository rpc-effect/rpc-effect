---
'@rpc-effect/client': patch
---

`client.dispose()` now always aborts the requests a link still has open. Before, a batched POST whose calls were all aborted could stay open after dispose, if the client had not yet started the protocol fiber that tears batches down.
