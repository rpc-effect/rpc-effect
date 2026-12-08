## Problem

<!-- Briefly describe the problem or motivation for this change. -->

## Solution

<!-- Summarize what changed and why. -->

## Verification

- [ ] `pnpm ready` (or `node scripts/verify-package.mjs <pkg>`)
- [ ] `pnpm -C site docs:snippets && pnpm docs:build && pnpm -C site docs:test` (if docs or public API changed)
- [ ] `node scripts/sync-parity-table.mjs && node scripts/verify-parity-table.mjs` (if `PARITY.md` changed)
- [ ] Updated JSDoc and package `README.md` (`## For AI agents`) for public API changes
