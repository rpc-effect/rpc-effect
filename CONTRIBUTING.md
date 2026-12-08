# Contributing to effect-trpc (`@rpc-effect/*`)

Thank you for your interest in contributing. This monorepo is built on Effect v4, TypeScript 7 (`tsgo`), Vite+ (`vp`), and Oxlint (`@effect/tsgo`).

## Prerequisites

- **Node.js** from [`.nvmrc`](.nvmrc) (library supports Node >= 22.18).
- **pnpm** matching `packageManager` in [`package.json`](package.json).
- Never install Node/pnpm via Homebrew or add per-package lint/format configs; all lint and format rules live in the root [`vite.config.ts`](vite.config.ts).

## Local setup

```bash
pnpm install --frozen-lockfile
pnpm exec vp run -r build   # builds workspace dist/ outputs required by checks and tests
```

## Common commands

| Task                                                            | Command                                                                      |
| --------------------------------------------------------------- | ---------------------------------------------------------------------------- |
| Format + lint (including Effect rules) + type-aware lint        | `pnpm check` (`pnpm check --fix` to autofix)                                 |
| Type-check all packages (`tsgo --build`)                        | `pnpm exec vp run typecheck`                                                 |
| Run all package runtime & type tests                            | `pnpm exec vp run -r test`                                                   |
| Verify a single package (build, check, typecheck, tests, JSDoc) | `node scripts/verify-package.mjs <name>`                                     |
| Verify JSDoc contracts & compile `@example` blocks              | `pnpm docs:check`                                                            |
| Sync & verify tRPC test parity table                            | `node scripts/sync-parity-table.mjs && node scripts/verify-parity-table.mjs` |
| Type-check snippets, build & test the docs site                 | `pnpm -C site docs:snippets && pnpm docs:build && pnpm -C site docs:test`    |
| Full local CI sequence                                          | `pnpm ready`                                                                 |

Always lint through `pnpm check` / `pnpm lint` (`effect-tsgo vp check` / `effect-tsgo vp lint`); plain `vp check` cannot load the `effecttsgo` plugin. Warnings fail lint (`--deny-warnings`).

## Conventions

- **Effect v4 APIs only:** verify signatures against `node_modules/effect/dist/**/*.d.ts` rather than relying on Effect v3 idioms.
- **Typed errors:** declare domain errors with `Schema.TaggedError` and pair every typed-error claim with a `.test-d.ts(x)` assertion.
- **Documentation:** every public export carries Effect-style JSDoc per [`docs/jsdoc-style.md`](docs/jsdoc-style.md). Update the package's `README.md` (including `## For AI agents`) and any affected guide/snippet under `site/` when changing public APIs.
- **tRPC parity:** update `packages/<name>/test/PARITY.md` when adding or changing ported tRPC coverage, then regenerate [`docs/trpc-test-parity.md`](docs/trpc-test-parity.md) with `node scripts/sync-parity-table.mjs`.
- **Dependencies:** use the shared catalog in [`pnpm-workspace.yaml`](pnpm-workspace.yaml); discuss new production dependencies before adding them.

## Pull requests

1. Keep pull requests focused and include tests covering observable behavior through the public API.
2. Run `pnpm ready` (and `pnpm docs:build && pnpm -C site docs:test` if docs or public exports changed).
3. Describe the problem, the fix, and the verification commands run in the PR description.
