# Versioning and support

What a version number promises, which changes count as breaking, and which runtimes and libraries
each release supports.

## Semantic versioning, before 1.0

The `@rpc-effect/*` packages follow [semantic versioning](https://semver.org). They are `0.x`
today, so the minor plays the role of the major:

| Release                 | May contain                                                  |
| ----------------------- | ------------------------------------------------------------ |
| patch (`0.1.0 → 0.1.1`) | fixes, documentation, new exports, wider peer ranges         |
| minor (`0.1.x → 0.2.0`) | anything a major may contain: breaking changes, wire changes |
| major (`1.0.0`)         | the first stable release; from then on, semver as usual      |

Pin a caret range on the minor (`^0.1.0` allows `0.1.x` only) and read the changelog before you
move to the next minor.

## One version for every package

Every published `@rpc-effect/*` package is released in lockstep, with one shared version: a fixed
[Changesets](https://github.com/changesets/changesets) group bumps them together, even when only
one changed. Install the same version of each one you use. Mixing `@rpc-effect/client@0.2` with
`@rpc-effect/core@0.1` is not supported.

## What counts as breaking

| Surface                  | Breaking                                                                                        |
| ------------------------ | ----------------------------------------------------------------------------------------------- |
| Public exports and types | removing or renaming an export, narrowing a parameter, widening a result, a new required option |
| Error types              | removing a `_tag`, changing an error's fields, a failure moving between typed error and defect  |
| Wire format              | anything an older client or server can no longer read: see [below](#wire-compatibility)         |
| Codegen output           | a change to `router.gen.ts` / `router.client.gen.ts` that needs code that reads them to change  |
| Codegen CLI              | removing or renaming a flag, a different exit code for the same input                           |
| Peer dependencies        | dropping a supported major of a peer (React 18, Next.js 15, `effect` 4)                         |

Not covered: modules outside the package `exports`, members whose name starts with `~`, the text of
error messages, the layout of `dist/`, and the exact shape of inferred types that the public type
helpers (`inferRouterOutputs`, `Handlers.From`, `Client`, …) do not name. Regenerated codegen output
that differs only in formatting or declaration order is not breaking either; re-run the generator
after an upgrade.

## Wire compatibility

Client and server must run the same major (before 1.0: the same minor). The wire format is
`effect/rpc`'s protocol carrying the payloads your schemas encode, and it changes only in a major.
Within one major, a newer server keeps answering older clients.

Client and server exchange the wire protocol version in the `x-rpc-effect-protocol` header, so a
mismatch is detected as such rather than as a failure to decode. See
[Serving over HTTP](./server/serving) for how the server handles it.

Your own schemas are part of the wire too. Changing a procedure's `payload`, `success` or `error`
schema is a breaking change for clients built against the old router, whatever the package
version. Deploy server and client from the same router, or keep schema changes additive (new
optional fields, new procedures).

## Peer dependencies

`effect` is a peer dependency of every package, as are the frameworks they adapt. Your app owns
one copy of each: a second copy of `effect` breaks services and `instanceof` checks (see
[troubleshooting](./troubleshooting#two-copies-of-effect)).

- A peer range is widened in any release.
- Raising a peer's minimum within its major is called out in the changelog.
- Dropping a major of a peer is a breaking change.

## ESM only

The packages ship ES modules with `.d.mts` types and no CommonJS build. Load them with `import`
from ESM, or through a bundler. Node's `require()` of ES modules may work, but it is not tested.

## Deprecation

An API is deprecated in a minor or patch: its JSDoc gets `@deprecated` with the replacement, so
your editor strikes it through, and the changelog says so. It is removed no earlier than the next
major (before 1.0: the next minor).

## Supported versions

| Dependency                                        | Supported        | Notes                                                                        |
| ------------------------------------------------- | ---------------- | ---------------------------------------------------------------------------- |
| Node.js                                           | `>=22.19.0`      | the `engines` field of every package; CI runs Node 22 and 24                 |
| `effect`                                          | `^4.2.1`         | Effect v4 only; v3 (`@effect/rpc`, `@effect/platform`) is not supported      |
| `@effect/platform-node`                           | `^4.2.1`         | optional peer, only for `@rpc-effect/server/node`                            |
| TypeScript (every package except codegen)         | 5.9 or newer     | the minimum `effect` 4 needs; the repository itself checks with TypeScript 7 |
| TypeScript (`@rpc-effect/codegen`)                | `>=7.0.2 <7.1.0` | see below                                                                    |
| React                                             | `>=18.2.0`       | `@rpc-effect/tanstack-react-query`, `next`, `start`                          |
| `@tanstack/react-query`                           | `^5.100.0`       |                                                                              |
| Next.js                                           | `>=15.0.0`       | `@rpc-effect/next`; 16.2 or newer when the app uses TypeScript 7 (below)     |
| `@tanstack/react-start`, `@tanstack/react-router` | `>=1.150.0`      | `@rpc-effect/start`                                                          |
| Electron                                          | `>=30.0.0`       | `@rpc-effect/electron`                                                       |

The ranges are the `peerDependencies` and `engines` of the published packages. CI runs the test
suites against the versions in the lockfile and against the floor of each range.

`@rpc-effect/codegen` reads your handler types through TypeScript 7's `typescript/unstable/*`
API. That API can change in any TypeScript release, so each codegen release is tested against
TypeScript 7.0.x: treat a newer TypeScript as untested until a codegen release says otherwise.

A Next.js app on TypeScript 7 (which codegen needs) needs Next.js 16.2 or newer. Earlier
releases load `next.config.ts` and the `tsconfig.json` `paths` through TypeScript's JavaScript API,
which TypeScript 7 does not provide: `next build` fails with `Failed to transpile "next.config.ts"`
(seen on 15.5 and 16.1) or cannot resolve `@/…` imports (15.0). An app on an older Next.js stays on
TypeScript 5.9 or 6, without codegen.

::: warning Gotchas

- `@rpc-effect/*` packages of different versions in one app are not supported, even when the
  package manager accepts them. Upgrade them together.
- A client and a server from different minors (before 1.0) may not understand each other. Deploy
  them together. Within one minor, either side can be upgraded first.
- TypeScript older than 5.9 may type-check your code differently or not at all: `effect` 4 does not
  support it.

:::

See also: [installation](./installation), [known limits](./advanced/limits).
