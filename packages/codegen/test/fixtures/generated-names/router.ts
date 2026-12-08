import { Procedure, Router } from '@rpc-effect/core';
import { Effect } from 'effect';
import type { Tree } from './models.js';
import { __i0, __i1, __i2, __r0, __r1, __r2 } from './schemas.js';

const tree: Tree = { label: 'root', children: [{ label: 'leaf', children: [] }] };

export const AppRouter = Router.make({
  tree: Procedure.query(() => Effect.succeed(tree)),
  echo: Procedure.input({ a: __i0, b: __i1, c: __i2, d: __r0, e: __r1, f: __r2 }).query(
    ({ a, f }) => Effect.succeed(`${a}${f}`),
  ),
});
