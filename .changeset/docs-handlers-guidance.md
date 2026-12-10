---
'@rpc-effect/server': patch
---

The README names `Handlers.make` as the default handler constructor and no longer claims Bun, Deno, Cloudflare Workers and Hono are tested: `toWebHandler` is tested on Node and expected to work on other fetch-compatible runtimes.
