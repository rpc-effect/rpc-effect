import { Procedure, Router } from '@rpc-effect/core';
import { Effect } from 'effect';
import type { Tree } from './models.js';

const tree: Tree = { label: 'root', children: [] };

// Exported under a name the generator also hands out to hoisted recursive schemas.
export const __r0 = Router.make({
  tree: Procedure.query(() => Effect.succeed(tree)),
});
