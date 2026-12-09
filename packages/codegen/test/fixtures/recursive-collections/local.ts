import { Procedure, Router } from '@rpc-effect/core';
import { Effect } from 'effect';

// Declared directly in the router module: cannot be imported by the client contract, must report
// a clear diagnostic without overflowing the stack.
export type LocalTree = ReadonlyArray<LocalTree>;
const value: LocalTree = [];

export const LocalRouter = Router.make({
  get: Procedure.query(() => Effect.succeed(value)),
});
