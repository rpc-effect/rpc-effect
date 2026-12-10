---
'@rpc-effect/core': minor
'@rpc-effect/server': minor
'@rpc-effect/client': minor
'@rpc-effect/next': minor
'@rpc-effect/start': minor
'@rpc-effect/electron': minor
---

Add opt-in `maxBodySize` and `maxBatchSize` options to every HTTP adapter (answered `413` before any handler runs) and a wire protocol version check: clients send `x-rpc-effect-protocol` (`PROTOCOL_VERSION`), servers and the Electron main process refuse another version, and `RpcTransportError` now carries `status` and `reason` (`"PayloadTooLarge"` or `"ProtocolVersionMismatch"`). Cross-origin deployments must allow the `x-rpc-effect-protocol` header in `Access-Control-Allow-Headers`.
