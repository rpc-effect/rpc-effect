---
'@rpc-effect/codegen': patch
---

On Windows, the bundler plugins and the loader now watch only the project's own sources, as native paths. Before, `node_modules` files slipped into the watch list because TypeScript reports `/`-separated file names.
