---
'@rpc-effect/electron': patch
---

The `electron` peer dependency (`>=30.0.0`) is now optional: the package never imports `electron` at runtime, so npm and pnpm no longer install the Electron binary for it. The lowest declared peer versions of every framework package (React 18.2, Next.js 15.0, TanStack Query 5.100, TanStack Start/Router 1.150, Electron 30) are now built and tested in CI.
