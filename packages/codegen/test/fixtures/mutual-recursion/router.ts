import { Procedure, Router } from '@rpc-effect/core';
import { Effect } from 'effect';
import type { A, NodeA } from './models.js';

const sampleA: A = {
  b: {
    a: { b: null },
    self: { a: null, self: null },
  },
};

const sampleRing: NodeA = {
  id: 'a1',
  next: {
    count: 2,
    next: {
      backToA: { id: 'a2', next: null },
      backToB: { count: 3, next: null },
    },
  },
};

export const AppRouter = Router.make({
  getA: Procedure.query(() => Effect.succeed(sampleA)),
  getRing: Procedure.query(() => Effect.succeed(sampleRing)),
});
