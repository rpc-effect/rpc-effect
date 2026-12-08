---
name: docs-and-api
description: Use when adding, renaming, or changing public exports, JSDoc, package READMEs, or documentation site pages and snippets in this effect-trpc repository.
---

# Document public APIs and site guides

Keep every public export, package README, VitePress guide, and LLM bundle in sync with the code.

## When a public API changes

1. **Barrel & JSDoc:** Export from `packages/<name>/src/index.ts` (and any subpath entry). Document every public export per `docs/jsdoc-style.md` (summary, **When to use**, **Details**, **Gotchas**, compiling **Example**, `@category`, `@since`).
2. **Package README:** Update `packages/<name>/README.md`, including its `## For AI agents` entry-point table and invariants. Keep `test/readme.test.ts(x)` aligned with the README examples.
3. **Guide & snippets:** Update the matching page under `site/guide/` and put non-trivial code samples in `site/snippets/` referenced with `<<< @/snippets/<path>#<region>`. Register any new page in `site/.vitepress/sidebar.ts`.
4. **LLM bundles:** `site/scripts/gen-llms.mjs` automatically reads `site/guide/`, `site/snippets/`, `packages/*/README.md`, and `site/api/` during `pnpm docs:build` — no manual edits to `llms*.txt` are needed.

## Verification

Run from the repository root after building (`pnpm exec vp run -r build`):

```bash
node scripts/verify-jsdoc.mjs <name>   # JSDoc contract + compile every @example
pnpm -C site docs:snippets             # tsgo type-check all site/snippets/*
pnpm docs:build                        # gen-api + gen-llms + vitepress build (fails on dead links)
pnpm -C site docs:test                 # build output, API anchor coverage, snippets, llms bundles
```

Completion criterion: every command above exits 0, every new export appears in `site/api/<pkg>.md` and `site/public/llms/<pkg>.txt`, and every snippet file under `site/snippets/` is referenced by a guide page.
