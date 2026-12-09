import { Procedure, Router } from '@rpc-effect/core';
import { Effect } from 'effect';
import type { MutableMapTree, MutableSetTree } from './models.js';

// No schema decodes to a mutable `Map` / `Set`, so a recursive type containing one cannot be
// hoisted as `Codec<T>`: generation must report it instead of writing modules that fail to compile.
const mapTree: MutableMapTree = new Map();
const setTree: MutableSetTree = new Set();

export const MutableRouter = Router.make({
  mapTree: Procedure.query(() => Effect.succeed(mapTree)),
  setTree: Procedure.query(() => Effect.succeed(setTree)),
});
