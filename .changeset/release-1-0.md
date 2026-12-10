---
'@rpc-effect/core': major
'@rpc-effect/server': major
'@rpc-effect/client': major
'@rpc-effect/tanstack-react-query': major
'@rpc-effect/next': major
'@rpc-effect/start': major
'@rpc-effect/electron': major
'@rpc-effect/test-utils': major
'@rpc-effect/codegen': major
---

First stable release: the public API now follows semver, so breaking changes wait for the next major. Every package now declares Node.js 22.19 or later in `engines` (was 22.18), the minimum of `@effect/platform-node` 4.2, so `npm install --engine-strict` on the declared floor succeeds.
