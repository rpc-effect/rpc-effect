import { Procedure, Router } from '@rpc-effect/core';
import { Effect, Schema } from 'effect';
import { ProtoImportedRouter } from './protoOther.js';

// Two different bindings named `__proto__`: the renamed shorthand must stay an own property.
const __proto__ = Schema.Finite;

export const ProtoRouter = Router.make({
  local: Procedure.input({ __proto__ }).query(() => Effect.succeed('local')),
  nested: ProtoImportedRouter,
});
